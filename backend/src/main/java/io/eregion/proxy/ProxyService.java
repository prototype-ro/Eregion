package io.eregion.proxy;

import java.util.List;
import java.util.UUID;

import org.springframework.stereotype.Service;

import io.eregion.card.Card;
import io.eregion.card.CardRepository;
import io.eregion.common.ApiException;
import io.eregion.proxy.ProxyDtos.ArtMemory;
import io.eregion.proxy.ProxyDtos.CardFacts;
import io.eregion.proxy.ProxyDtos.ChatReply;
import io.eregion.proxy.ProxyDtos.ChatTurn;
import io.eregion.proxy.ProxyDtos.DeckMemory;
import io.eregion.proxy.ProxyDtos.Direction;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Generation;
import io.eregion.proxy.ProxyDtos.Lore;
import io.eregion.proxy.ProxyDtos.Mode;
import io.eregion.proxy.ProxyDtos.Parts;
import io.eregion.proxy.ProxyDtos.Pitches;
import io.eregion.proxy.ProxyDtos.RenderReply;
import io.eregion.proxy.ProxyDtos.Treatment;

/** Proxy treatments of a deck: who may touch them, what the model is told, and what is kept. */
@Service
public class ProxyService {

	/** A card's entries in a deck are numbered from 1; a thread belongs to one of them. */
	static final int MAX_COPY = 99;
	/** A deck keeps at most this many lessons; past it the player prunes the list first. */
	static final int MAX_LESSONS = 60;
	/** Approved designs sent with a generation, newest first. */
	static final int MAX_DESIGNS = 12;
	/** How much of a card's thread goes with each request: its last entries. */
	static final int THREAD = 14;
	/** A rejection reason given this many times across the deck is offered as a lesson. */
	static final int RECURRING = 3;
	/** The largest render accepted for feedback. */
	static final int MAX_RENDER_BYTES = 10 * 1024 * 1024;

	private final ProxyRepository repository;
	private final CardRepository cards;
	private final ProxyPromptService prompts;
	private final LlmClient llm;

	public ProxyService(ProxyRepository repository, CardRepository cards, ProxyPromptService prompts, LlmClient llm) {
		this.repository = repository;
		this.cards = cards;
		this.prompts = prompts;
		this.llm = llm;
	}

	public Lore lore(UUID userId, UUID deckId) {
		owned(deckId, userId);
		return repository.lore(deckId);
	}

	public Lore saveLore(UUID userId, UUID deckId, String lore, String mjParams) {
		owned(deckId, userId);
		repository.saveLore(deckId, lore, mjParams);
		return repository.lore(deckId);
	}

	/** Saves only the Midjourney parameters; the deck lore itself is owned by the Lore section. */
	public Lore saveMjParams(UUID userId, UUID deckId, String mjParams) {
		owned(deckId, userId);
		repository.saveMjParams(deckId, mjParams);
		return repository.lore(deckId);
	}

	public List<Treatment> treatments(UUID userId, UUID deckId) {
		owned(deckId, userId);
		return repository.treatments(deckId);
	}

	/**
	 * Asks the model for a new generation and makes it the current one. With an instruction and an earlier result, the earlier result
	 * is sent along so the model changes only what was asked. Nothing is written when the model fails.
	 */
	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText) {
		return generate(userId, deckId, cardId, copy, mode, instruction, ignoreType, ignoreRulesText, false);
	}

	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText,
			boolean loreOnly) {
		return generate(userId, deckId, cardId, copy, mode, instruction, ignoreType, ignoreRulesText, loreOnly, null);
	}

	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText,
			boolean loreOnly, String tier) {
		return generate(userId, deckId, cardId, copy, mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, false);
	}

	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText,
			boolean loreOnly, String tier, boolean ignoreLore) {
		return generate(userId, deckId, cardId, copy, mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, ignoreLore, null);
	}

	/**
	 * @param premise what the player wants the card to show ("a dark Thranduil"), or null to let the deck decide. It is kept in the
	 *        history as the generation's instruction when there is no refine instruction.
	 */
	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText,
			boolean loreOnly, String tier, boolean ignoreLore, String premise) {
		return generate(userId, deckId, cardId, copy, mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, ignoreLore, Direction.premise(premise), null);
	}

	/**
	 * @param direction premise, chosen character and race, and a pitch the player picked (which replaces the concept pass)
	 * @param reason why the player turned down the current result, kept in the card's thread with that result's prompt
	 */
	public Treatment generate(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText,
			boolean loreOnly, String tier, boolean ignoreLore, Direction direction, String reason) {
		owned(deckId, userId);
		Direction asked = direction == null ? Direction.NONE : direction;
		String premise = asked.premise();
		Card card = cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		Lore lore = repository.lore(deckId);

		Draft previous = repository.treatment(deckId, cardId, copy)
				.map(Treatment::current)
				.map(g -> g == null ? null : new Draft(g.nickname(), g.character(), g.prompt()))
				.orElse(null);

		if (present(reason) && previous != null) {
			repository.addNote(deckId, cardId, copy, "REJECT", reason, previous.prompt());
		}
		String effectiveLore = ignoreLore ? "" : lore.lore();
		Draft draft = prompts.generate(effectiveLore, facts(card), mode, repository.picks(deckId, cardId, copy), previous, instruction, ignoreType,
				ignoreRulesText, loreOnly && !ignoreLore, ignoreLore ? null : tier, memory(deckId, cardId, copy, ignoreLore), asked);

		String asking = asking(asked);
		if (present(instruction)) {
			repository.addNote(deckId, cardId, copy, "REFINE", instruction, null);
		}
		if (present(asking)) {
			repository.addNote(deckId, cardId, copy, "PREMISE", asking, null);
		}
		if (present(asked.concept())) {
			repository.addNote(deckId, cardId, copy, "PITCH", asked.concept(), null);
		}
		String recorded = present(instruction) ? instruction : present(asked.concept()) ? "Pitch: " + asked.concept().strip()
				: present(asking) ? asking : instruction;
		repository.record(deckId, cardId, copy, mode, recorded, draft, llm.modelName());
		return repository.treatment(deckId, cardId, copy).orElseThrow();
	}

	/** What the player asked the card to show, in one line for the history and the thread, or null. */
	static String asking(Direction direction) {
		var parts = new java.util.ArrayList<String>();
		if (present(direction.character())) {
			parts.add("Character: " + direction.character().strip() + (present(direction.race()) ? " (" + direction.race().strip() + ")" : ""));
		}
		if (present(direction.premise())) {
			parts.add("Premise: " + direction.premise().strip());
		}
		if (!direction.palette().isEmpty() || present(direction.background())) {
			parts.add("Colours: " + (direction.palette().isEmpty() ? "any" : String.join(", ", direction.palette()))
					+ (present(direction.background()) ? " on " + direction.background().strip() : ""));
		}
		return parts.isEmpty() ? null : String.join(". ", parts);
	}

	/** Three pitches for the card, from the same context a generation gets. Nothing is saved. */
	public Pitches pitches(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			boolean ignoreLore, String tier, Direction direction) {
		owned(deckId, userId);
		Card card = cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		String effectiveLore = ignoreLore ? "" : repository.lore(deckId).lore();
		return prompts.pitches(effectiveLore, facts(card), mode, repository.picks(deckId, cardId, copy), ignoreType, ignoreRulesText, loreOnly && !ignoreLore,
				ignoreLore ? null : tier, memory(deckId, cardId, copy, ignoreLore), direction);
	}

	/** Saves the player's own edit of the prompt's parts as a new current generation. No model call. */
	public Treatment editParts(UUID userId, UUID deckId, UUID cardId, int copy, Parts parts) {
		owned(deckId, userId);
		Treatment treatment = repository.treatment(deckId, cardId, copy).orElseThrow(() -> ApiException.notFound("Proxy"));
		Generation current = currentOf(treatment);
		String prompt = ProxyPromptService.assemble(parts, current.prompt());
		repository.addNote(deckId, cardId, copy, "EDIT", "edited the prompt's parts by hand", current.prompt());
		repository.record(deckId, cardId, copy, treatment.mode(), "Edited by hand", new Draft(current.nickname(), current.character(), prompt, parts),
				current.model());
		return repository.treatment(deckId, cardId, copy).orElseThrow();
	}

	/** Has the model rewrite one part of the current prompt by the player's instruction, keeping the other parts. */
	public Treatment rewritePart(UUID userId, UUID deckId, UUID cardId, int copy, String part, String instruction) {
		owned(deckId, userId);
		Card card = cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		Treatment treatment = repository.treatment(deckId, cardId, copy).orElseThrow(() -> ApiException.notFound("Proxy"));
		Generation current = currentOf(treatment);
		if (current.parts() == null) {
			throw ApiException.badRequest("This prompt was made before prompts came in parts. Generate again to get one you can edit part by part.");
		}
		Draft draft = new Draft(current.nickname(), current.character(), current.prompt(), current.parts());
		String text = prompts.rewritePart(repository.lore(deckId).lore(), facts(card), treatment.mode(), memory(deckId, cardId, copy, false), draft,
				current.parts(), part, instruction);
		Parts parts = current.parts().with(part, text);
		repository.addNote(deckId, cardId, copy, "REFINE", "rewrite the " + part + ": " + instruction, null);
		repository.record(deckId, cardId, copy, treatment.mode(), "Rewrote the " + part + ": " + instruction,
				new Draft(current.nickname(), current.character(), ProxyPromptService.assemble(parts, current.prompt()), parts), llm.modelName());
		return repository.treatment(deckId, cardId, copy).orElseThrow();
	}

	/** Judges the player's render against the current prompt, keeps what it taught in the card's thread, and makes the fixed prompt current. */
	public RenderReply render(UUID userId, UUID deckId, UUID cardId, int copy, String mediaType, String base64) {
		owned(deckId, userId);
		Card card = cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		Treatment treatment = repository.treatment(deckId, cardId, copy).orElseThrow(() -> ApiException.notFound("Proxy"));
		Generation current = currentOf(treatment);
		byte[] image;
		try {
			image = java.util.Base64.getDecoder().decode(base64.replaceFirst("^data:[^,]*,", ""));
		}
		catch (IllegalArgumentException ex) {
			throw ApiException.badRequest("The image could not be read.");
		}
		if (image.length == 0 || image.length > MAX_RENDER_BYTES) {
			throw ApiException.badRequest("The image must be at most 10 MB.");
		}
		var result = prompts.render(repository.lore(deckId).lore(), facts(card), treatment.mode(), repository.picks(deckId, cardId, copy),
				memory(deckId, cardId, copy, false), new Draft(current.nickname(), current.character(), current.prompt(), current.parts()), image, mediaType);
		String found = result.diagnosis().isEmpty() ? "no clear cause named" : String.join("; ", result.diagnosis());
		repository.addNote(deckId, cardId, copy, "RENDER", found, current.prompt());
		repository.record(deckId, cardId, copy, treatment.mode(), "Fixed from the render: " + found, result.draft(), llm.modelName());
		return new RenderReply(repository.treatment(deckId, cardId, copy).orElseThrow(), result.diagnosis(), result.lesson());
	}

	public ArtMemory saveCharacter(UUID userId, UUID deckId, String name, String race, String design) {
		owned(deckId, userId);
		repository.saveCharacter(deckId, name, race, design);
		return artMemory(userId, deckId);
	}

	public ArtMemory deleteCharacter(UUID userId, UUID deckId, UUID characterId) {
		owned(deckId, userId);
		if (!repository.deleteCharacter(deckId, characterId)) {
			throw ApiException.notFound("Character");
		}
		return artMemory(userId, deckId);
	}

	private static Generation currentOf(Treatment treatment) {
		if (treatment.current() == null) {
			throw ApiException.badRequest("There is no current prompt for this card yet.");
		}
		return treatment.current();
	}

	private static boolean present(String value) {
		return value != null && !value.isBlank();
	}

	/** A free-form, non-committing reply: discuss a direction before spending a generation on it. Nothing is saved. */
	public ChatReply chat(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, boolean ignoreType, boolean ignoreRulesText, List<ChatTurn> messages) {
		return chat(userId, deckId, cardId, copy, mode, ignoreType, ignoreRulesText, false, messages);
	}

	public ChatReply chat(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			List<ChatTurn> messages) {
		return chat(userId, deckId, cardId, copy, mode, ignoreType, ignoreRulesText, loreOnly, messages, false);
	}

	public ChatReply chat(UUID userId, UUID deckId, UUID cardId, int copy, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			List<ChatTurn> messages, boolean ignoreLore) {
		owned(deckId, userId);
		Card card = cards.findById(cardId).orElseThrow(() -> ApiException.notFound("Card"));
		Lore lore = repository.lore(deckId);
		Draft current = repository.treatment(deckId, cardId, copy)
				.map(Treatment::current)
				.map(g -> g == null ? null : new Draft(g.nickname(), g.character(), g.prompt()))
				.orElse(null);

		String effectiveLore = ignoreLore ? "" : lore.lore();
		String system = prompts.chatSystem(effectiveLore, facts(card), mode, ignoreType, ignoreRulesText, loreOnly && !ignoreLore, current,
				memory(deckId, cardId, copy, ignoreLore));
		List<LlmClient.Turn> turns = messages.stream().map(m -> new LlmClient.Turn(m.role(), m.content())).toList();
		return new ChatReply(llm.chat(system, turns));
	}

	public List<Generation> history(UUID userId, UUID deckId, UUID cardId, int copy) {
		owned(deckId, userId);
		return repository.treatment(deckId, cardId, copy).map(t -> repository.history(t.id())).orElse(List.of());
	}

	public Treatment setCurrent(UUID userId, UUID deckId, UUID cardId, int copy, UUID generationId) {
		owned(deckId, userId);
		Treatment treatment = repository.treatment(deckId, cardId, copy).orElseThrow(() -> ApiException.notFound("Proxy"));
		if (!repository.generationBelongs(treatment.id(), generationId)) {
			throw ApiException.notFound("Generation");
		}
		Generation picked = repository.history(treatment.id()).stream().filter(g -> g.id().equals(generationId)).findFirst()
				.orElseThrow(() -> ApiException.notFound("Generation"));
		repository.upsertTreatment(deckId, cardId, copy, picked.nickname() != null ? Mode.NICKNAME : Mode.RESKIN);
		repository.setCurrent(treatment.id(), generationId);
		return repository.treatment(deckId, cardId, copy).orElseThrow();
	}

	/** Approves the card's current generation as its design (or takes the approval back). */
	public Treatment confirm(UUID userId, UUID deckId, UUID cardId, int copy, boolean confirmed) {
		owned(deckId, userId);
		Treatment treatment = repository.treatment(deckId, cardId, copy).orElseThrow(() -> ApiException.notFound("Proxy"));
		if (confirmed && treatment.current() == null) {
			throw ApiException.badRequest("There is no current prompt to approve yet.");
		}
		repository.confirm(treatment.id(), confirmed);
		return repository.treatment(deckId, cardId, copy).orElseThrow();
	}

	public ArtMemory artMemory(UUID userId, UUID deckId) {
		owned(deckId, userId);
		var lessons = repository.lessons(deckId);
		// a reason already written into a lesson is not offered again
		var recurring = repository.recurringReasons(deckId, RECURRING).stream()
				.filter(reason -> lessons.stream().noneMatch(l -> l.lesson().toLowerCase(java.util.Locale.ROOT).contains(reason.toLowerCase(java.util.Locale.ROOT))))
				.toList();
		return new ArtMemory(repository.artRules(deckId), lessons, repository.characters(deckId), recurring);
	}

	public ArtMemory saveArtRules(UUID userId, UUID deckId, String rules) {
		owned(deckId, userId);
		repository.saveArtRules(deckId, rules);
		return artMemory(userId, deckId);
	}

	public ArtMemory addLesson(UUID userId, UUID deckId, String lesson) {
		owned(deckId, userId);
		if (repository.lessons(deckId).size() >= MAX_LESSONS) {
			throw ApiException.badRequest("This deck already has " + MAX_LESSONS + " lessons. Remove some before adding more.");
		}
		repository.addLesson(deckId, lesson);
		return artMemory(userId, deckId);
	}

	public ArtMemory deleteLesson(UUID userId, UUID deckId, UUID lessonId) {
		owned(deckId, userId);
		if (!repository.deleteLesson(deckId, lessonId)) {
			throw ApiException.notFound("Lesson");
		}
		return artMemory(userId, deckId);
	}

	/**
	 * What the deck remembers for one card's request. Rules and lessons always apply; approved designs belong to the
	 * deck's lore, so a request that leaves the lore out leaves them out too.
	 */
	private DeckMemory memory(UUID deckId, UUID cardId, int copy, boolean ignoreLore) {
		List<String> lessons = repository.lessons(deckId).stream().map(ProxyDtos.Lesson::lesson).toList();
		return new DeckMemory(repository.artRules(deckId), lessons, ignoreLore ? List.of() : repository.designs(deckId, cardId, copy, MAX_DESIGNS),
				ignoreLore ? List.of() : repository.characters(deckId), repository.notes(deckId, cardId, copy, THREAD));
	}

	private void owned(UUID deckId, UUID userId) {
		if (!repository.ownsDeck(deckId, userId)) {
			throw ApiException.notFound("Deck");
		}
	}

	private static CardFacts facts(Card card) {
		return new CardFacts(card.name(), card.manaCost(), card.typeLine(), card.colors(), card.oracleText());
	}
}
