package io.eregion.proxy;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import io.eregion.common.ApiException;
import io.eregion.proxy.ProxyDtos.CardFacts;
import io.eregion.proxy.ProxyDtos.CardNote;
import io.eregion.proxy.ProxyDtos.Character;
import io.eregion.proxy.ProxyDtos.DeckMemory;
import io.eregion.proxy.ProxyDtos.Design;
import io.eregion.proxy.ProxyDtos.Direction;
import io.eregion.proxy.ProxyDtos.LibraryCharacter;
import io.eregion.proxy.ProxyDtos.Parts;
import io.eregion.proxy.ProxyDtos.Pitches;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Mode;
import io.eregion.proxy.ProxyDtos.Pick;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Turns a deck's lore and one card into a request for the model, and the model's JSON answer into a {@link Draft}. */
@Service
public class ProxyPromptService {

	private static final Logger log = LoggerFactory.getLogger(ProxyPromptService.class);

	static final int ATTEMPTS = 3;
	static final int MAX_PROMPT = 4000;
	static final int MAX_NICKNAME = 80;
	static final int MAX_FIELD = 400;
	private static final JsonMapper JSON = JsonMapper.builder().build();
	/** Words of a printed name that say nothing about it, so a nickname may share them. */
	private static final Set<String> FILLER = Set.of("the", "of", "and", "for", "with", "from", "into", "upon", "that", "this");

	/** The reply was not the JSON we asked for. One retry, then the card fails. */
	static class BadReply extends RuntimeException {
		BadReply(String message) {
			super(message);
		}
	}

	/** One real-printed-card reference prompt, used as a structural anchor — never copied onto the new card. */
	record ArchiveEntry(String name, String register, String subtype, String style, String prompt) {
	}

	private static final Pattern ARCHIVE_LINE = Pattern
			.compile("^-\\s+\\*\\*(.+?)\\*\\*\\s*\\|\\s*(.+?)\\s*\\|\\s*(.+?)\\s*\\|\\s*(.+?)\\s*\\|\\s*(.+)$");

	/** Subtype keyword -> regex over the oracle text that signals it. Checked in order; the first match wins. */
	private static final List<java.util.Map.Entry<String, Pattern>> SUBTYPE_SIGNALS = List.of(
			java.util.Map.entry("Removal", Pattern.compile("(?i)\\b(destroy|exile)\\b")),
			java.util.Map.entry("Counter", Pattern.compile("(?i)\\bcounter target\\b")),
			java.util.Map.entry("Combat trick", Pattern.compile("(?i)\\bgets?\\s+[+\\-]\\d+/[+\\-]\\d+\\b")),
			java.util.Map.entry("Damage prevention", Pattern.compile("(?i)\\bprevent\\b")),
			java.util.Map.entry("Tempo", Pattern.compile("(?i)\\breturn target\\b")),
			java.util.Map.entry("Card selection", Pattern.compile("(?i)\\bdraw\\s+\\w*\\s*cards?\\b")));

	/** The card-art craft, one file per kind of card (built from the skills by backend/scripts/sync_craft.py). */
	static final List<String> CRAFT_KINDS = List.of("method", "land", "dragon", "enchantment", "instant", "sorcery", "artifact");

	private final LlmClient llm;
	private final String rules;
	private final java.util.Map<String, String> craft;
	private final List<ArchiveEntry> instantArchive;

	public ProxyPromptService(LlmClient llm) {
		this.llm = llm;
		this.rules = resource("/proxy-rules.md");
		var loaded = new java.util.LinkedHashMap<String, String>();
		for (String kind : CRAFT_KINDS) {
			loaded.put(kind, resource("/craft/" + kind + ".md"));
		}
		this.craft = java.util.Collections.unmodifiableMap(loaded);
		this.instantArchive = loadArchive("/instant-reference-prompts.md");
	}

	private static String resource(String path) {
		try (var in = ProxyPromptService.class.getResourceAsStream(path)) {
			if (in == null) {
				throw new IllegalStateException("Missing resource " + path);
			}
			return new String(in.readAllBytes(), StandardCharsets.UTF_8);
		}
		catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
	}

	/**
	 * Which craft files apply to a card: the general method always, plus the one for its kind. A creature is designed as a
	 * character whatever else its type line says (an artifact or enchantment creature too); a dragon gets the dragon craft.
	 */
	static List<String> craftKinds(String typeLine) {
		String type = nullToEmpty(typeLine).toLowerCase(Locale.ROOT);
		String kind = null;
		if (type.contains("creature")) {
			kind = type.contains("dragon") ? "dragon" : null;
		}
		else if (type.contains("land")) {
			kind = "land";
		}
		else if (type.contains("instant")) {
			kind = "instant";
		}
		else if (type.contains("sorcery")) {
			kind = "sorcery";
		}
		else if (type.contains("enchantment")) {
			kind = "enchantment";
		}
		else if (type.contains("artifact")) {
			kind = "artifact";
		}
		return kind == null ? List.of("method") : List.of("method", kind);
	}

	/**
	 * The system prompt for one card: the fixed rules, then the craft for its kind. It is the same for every card of a
	 * kind, so the model service can cache it. With the type withheld only the general method is sent, since the lore
	 * decides what the subject is.
	 */
	String systemFor(CardFacts card, boolean ignoreType) {
		var out = new StringBuilder(rules.strip());
		out.append("\n\n# Craft reference for this card's type\n\n")
				.append("How to design strong card art for this kind of card. Apply it while designing. Where it conflicts with the rules ")
				.append("above or the deck lore (the output format, the aspect ratio, the closing suffix, what to name), the rules above and ")
				.append("the deck lore win. Its examples are illustrations, never content to copy.\n\n");
		for (String kind : ignoreType ? List.of("method") : craftKinds(card.typeLine())) {
			out.append(craft.get(kind).strip()).append("\n\n");
		}
		return out.toString();
	}

	/** Parses the `- **Name** | Register | Subtype | style | prompt` lines of a reference-prompt archive file. Missing file -> empty list. */
	static List<ArchiveEntry> loadArchive(String resource) {
		List<ArchiveEntry> entries = new ArrayList<>();
		try (var in = ProxyPromptService.class.getResourceAsStream(resource)) {
			if (in == null) {
				return entries;
			}
			for (String line : new String(in.readAllBytes(), StandardCharsets.UTF_8).split("\n")) {
				var m = ARCHIVE_LINE.matcher(line.strip());
				if (m.matches()) {
					entries.add(new ArchiveEntry(m.group(1).strip(), m.group(2).strip(), m.group(3).strip(), m.group(4).strip(), m.group(5).strip()));
				}
			}
		}
		catch (IOException ex) {
			throw new UncheckedIOException(ex);
		}
		return entries;
	}

	/** The card's subtype guessed from its oracle text (same rough categories the archive is tagged with), or null when nothing matched. */
	static String subtypeOf(CardFacts card) {
		String text = nullToEmpty(card.oracleText());
		for (var signal : SUBTYPE_SIGNALS) {
			if (signal.getValue().matcher(text).find()) {
				return signal.getKey();
			}
		}
		return null;
	}

	/**
	 * Up to 3 real-art anchors for this card: entries whose Subtype field contains the guessed subtype, falling back to the Collision register
	 * when nothing matches so there's always at least a structural example. Only called for Instant cards with their rules text visible to the
	 * model — without real oracle text there's nothing to classify a subtype from.
	 */
	List<ArchiveEntry> anchorsFor(CardFacts card) {
		if (instantArchive.isEmpty() || nullToEmpty(card.typeLine()).toLowerCase(Locale.ROOT).indexOf("instant") < 0) {
			return List.of();
		}
		String subtype = subtypeOf(card);
		List<ArchiveEntry> matched = subtype == null ? List.of()
				: instantArchive.stream().filter(e -> e.subtype().toLowerCase(Locale.ROOT).contains(subtype.toLowerCase(Locale.ROOT))).limit(3).toList();
		if (!matched.isEmpty()) {
			return matched;
		}
		return instantArchive.stream().filter(e -> "Collision".equalsIgnoreCase(e.register())).limit(2).toList();
	}

	static boolean isInstantOrSorcery(CardFacts card) {
		String type = nullToEmpty(card.typeLine()).toLowerCase(Locale.ROOT);
		return type.contains("instant") || type.contains("sorcery");
	}

	/**
	 * A free-form (not JSON-constrained) call that lets the model actually deliberate — pick a register, sketch three
	 * divergent concepts, commit to one — before the JSON-locked generation call has to decide anything, so the
	 * concept is chosen in the open rather than inside the call that must also get the JSON right. Returns null (and
	 * logs a warning) rather than failing the whole generation if the
	 * brainstorming call itself errors — the final call still works without it, just with less deliberation behind it.
	 */
	String tryBrainstorm(String system, String lore, CardFacts card, Mode mode, List<Pick> others, String tier, List<ArchiveEntry> anchors,
			DeckMemory memory, Direction direction) {
		try {
			String ask = userMessage(lore, card, mode, others, null, null, false, false, false, tier, anchors, memory, direction)
					+ (isInstantOrSorcery(card) ? brainstormTask() : conceptTask());
			return llm.chat(system, List.of(new LlmClient.Turn("user", ask))).strip();
		}
		catch (RuntimeException ex) {
			log.warn("Brainstorm pass failed, generating without it: {}", ex.toString());
			return null;
		}
	}

	/**
	 * The concept pass for every card that is not an instant or sorcery: decide who and what the card shows, and three
	 * divergent ways to stage it, before the JSON call has to commit to anything. This is what keeps cards from coming out
	 * as generic portraits that look like each other.
	 */
	static String conceptTask() {
		return "\n# Task — concept pass only, do not write JSON yet\n\n"
				+ "Do not answer with JSON in this reply. In plain prose, under 320 words:\n"
				+ "1. The mechanic as one witnessed moment: what would someone standing there see happen, once, physically?\n"
				+ "2. Who or what the card shows, following the deck rules and lore in order (the deck's theme and character order win over "
				+ "general habits), and that subject's personality in one sentence.\n"
				+ "3. The subject's design: if the deck rules or an approved design already fix this subject's look, restate it word for word. "
				+ "Otherwise design it now in concrete, countable physical parts (silhouette, head and face or the absence of one, crown or "
				+ "headgear with a size anchor, garments and their material, what the hands hold), plus the one signature detail that ties it "
				+ "to the mechanic. No film costume description beyond what the deck rules allow.\n"
				+ "4. Three divergent stagings, one line each, that differ in at least three of: pose (named as one real action, such as "
				+ "arms spread cruciform or a sprinter's lunge, never left/right limb instructions), camera, setting and its one landmark, light "
				+ "and the hottest point, the reactor or consequence.\n"
				+ "5. Check each staging against \"# Already chosen for other cards in this deck\" and the approved designs: cross out any that "
				+ "repeats a setting, pose, camera, palette or signature already used. Pick the strongest survivor and say in one sentence why "
				+ "the others lost.\n"
				+ "6. The final visual plan, in this order: subject and design, pose, setting, light sources (key light, rim light and which point "
				+ "is the hottest), three named colours with a warm/cool contrast, camera and what must be fully in frame.\n"
				+ "This is the only place the deliberation happens; the next message asks for the final JSON built from the plan you commit to here.\n";
	}

	static String brainstormTask() {
		return "\n# Task — brainstorm only, do not write JSON yet\n\n"
				+ "Do not answer with JSON in this reply. In plain prose, under 260 words: name which of the six instant/sorcery "
				+ "registers from \"# What to draw, by card type\" fits this specific card and why in one sentence. "
				+ "If real-art reference anchors were given above, starting from one is mandatory, not optional: quote or closely "
				+ "paraphrase the closest anchor's actual clause structure, then show the transformation clause by clause — what "
				+ "each clause's content word becomes for this card, keeping the same clause order, same rough density, same level "
				+ "of physical specificity, same approximate length. Do not invent a scene from a blank page that merely resembles "
				+ "the anchor in your memory of it; the anchor's text is the literal starting draft you edit. "
				+ "Then write two more variations of that SAME transformation, each changing one further clause (the setting's "
				+ "landmark in one, the signature detail in the other) — three variations sharing one visible skeleton, not three "
				+ "unrelated fresh ideas. If no anchors were given, sketch three divergent one-line concepts from scratch instead. "
				+ "Before picking one of the three: name each variation's object category and its setting's landmark in one short "
				+ "clause each, then check both against every `signature` already listed under \"# Already chosen for other cards "
				+ "in this deck\" (including a lore landmark or sigil another card already centered its signature on) and cross out "
				+ "any variation that repeats a category, device or landmark already used there — a lore prop named once in the deck "
				+ "lore is not exempt from this just because the lore names it. Pick the strongest survivor and say in one sentence "
				+ "why the other two lost (repetition, or the other usual reasons); name the one cliché from \"# An interruption, "
				+ "not a trope\" this card is most tempted toward and confirm the pick avoids it. This is the only place that "
				+ "deliberation happens — the next message asks for the final JSON built directly from what you commit to here.\n";
	}

	/**
	 * @param previous the current result when refining, otherwise null
	 * @param instruction what to change when refining, otherwise null
	 * @param ignoreType when true, the card's own printed type/subtype is not binding — the lore decides what this subject actually is
	 * @param ignoreRulesText when true, the card's own rules text is not binding — the subject comes from the lore and the type alone
	 */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText) {
		return generate(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, false);
	}

	/** @param loreOnly when true the model is sent nothing of the card but its type (creature type for a creature, card type otherwise), so the deck lore alone shapes the result */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly) {
		return generate(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, null);
	}

	/** @param tier the lore group the card must be placed in, or null or blank to let the model choose */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier) {
		return generate(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, DeckMemory.EMPTY);
	}

	/** @param memory the deck's standing rules, lessons from earlier renders and approved designs, sent with every request */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, DeckMemory memory) {
		return generate(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, memory, Direction.NONE);
	}

	/** @param premise what the player wants this card to show ("a dark Thranduil"), or null to let the deck rules and lore decide */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, DeckMemory memory, String premise) {
		return generate(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, memory, Direction.premise(premise));
	}

	/**
	 * @param direction what the player asked for: a premise, a character (and race), and a pitch they picked. A picked pitch takes
	 *        the place of the concept pass, so the prompt is written straight from it.
	 */
	public Draft generate(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, DeckMemory memory, Direction direction) {
		Direction asked = direction == null ? Direction.NONE : direction;
		List<ArchiveEntry> anchors = (ignoreRulesText || loreOnly) ? List.of() : anchorsFor(card);
		if (isInstantOrSorcery(card)) {
			log.info("[diag] card={} subtype={} anchors={}", card.name(), subtypeOf(card),
					anchors.stream().map(a -> a.name() + " (" + a.register() + ")").toList());
		}
		String system = systemFor(card, ignoreType);
		String user = userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, anchors, memory, asked);
		String picked = blank(asked.concept());
		String concept = !picked.isEmpty() ? picked
				: (!ignoreRulesText && !loreOnly) ? tryBrainstorm(system, lore, card, mode, others, tier, anchors, memory, asked) : null;
		{
			if (concept != null) {
				log.info("[diag] card={} concept={}", card.name(), concept);
				user += "\n# Committed concept (" + (picked.isEmpty() ? "from a separate concept pass" : "the pitch the player picked")
						+ ", before this JSON is written)\n\n" + concept
						+ "\n\nBuild the final prompt from this committed concept — do not reopen the concept choice. Write it in the plan's order "
							+ "(subject and design, pose, setting, light with the hottest point named, three named colours, camera and framing), one "
							+ "concrete fact per clause, and keep every countable design detail from the plan.\n";
			}
		}
		return answer(system, user, card, mode, lore, tier, llm::complete).draft();
	}

	/** A checked answer and the raw reply it came from (for fields beyond the draft). */
	record Answered(Draft draft, String reply) {
	}

	/** Asks until the reply parses and passes the checks; a rejected answer is sent back with the reason, so the retry fixes exactly that. */
	Answered answer(String system, String user, CardFacts card, Mode mode, String lore, String tier,
			java.util.function.BinaryOperator<String> call) {
		BadReply last = null;
		for (int attempt = 0; attempt < ATTEMPTS; attempt++) {
			String ask = last == null ? user : user + "\n# Your previous answer was rejected\n\n" + last.getMessage() + ". Answer again and fix exactly that.\n";
			String reply = call.apply(system, ask);
			try {
				Draft draft = parse(reply, mode);
				String problem = problemWith(card, mode, draft, loreTermsOf(reply), lore, tier);
				if (problem != null) {
					throw new BadReply(problem);
				}
				draft = new Draft(draft.nickname(), draft.character(), withVividColour(withFraming(draft.prompt(), card.typeLine())), draft.parts());
				return new Answered(draft, reply);
			}
			catch (BadReply ex) {
				last = ex;
			}
		}
		throw ApiException.unavailable("The model's answer could not be read (" + last.getMessage() + "). Try again.");
	}

	/**
	 * Three ways to stage the card, for the player to pick from before any prompt is written. Same context as a generation
	 * (deck lore, memory, the card's thread, the player's direction), no prompt yet.
	 */
	public Pitches pitches(String lore, CardFacts card, Mode mode, List<Pick> others, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			String tier, DeckMemory memory, Direction direction) {
		String system = systemFor(card, ignoreType);
		List<ArchiveEntry> anchors = (ignoreRulesText || loreOnly) ? List.of() : anchorsFor(card);
		String user = userMessage(lore, card, mode, others, null, null, ignoreType, ignoreRulesText, loreOnly, tier, anchors, memory, direction)
				+ pitchTask();
		String reason = "not JSON";
		for (int attempt = 0; attempt < 2; attempt++) {
			String reply = llm.complete(system, attempt == 0 ? user : user + "\n# Your previous answer was rejected\n\n" + reason + ". Answer again.\n");
			try {
				return parsePitches(reply);
			}
			catch (BadReply ex) {
				reason = ex.getMessage();
			}
		}
		throw ApiException.unavailable("The model's pitches could not be read (" + reason + "). Try again.");
	}

	static String pitchTask() {
		return "\n# Task — three pitches, no prompt yet\n\n"
				+ "Do the concept work (the moment the mechanic shows, who or what the card shows by the deck rules and the player's direction, "
				+ "that subject's design in concrete parts) and stop before writing any Midjourney prompt. Then offer three stagings that differ "
				+ "in at least three of: pose, camera, setting and its landmark, light and its hottest point, reactor. Each pitch is 2 to 4 "
				+ "sentences a player can picture at once: who, doing what, where, lit how, seen from where. Check each against the deck's other "
				+ "cards and this card's thread and do not repeat what was already used or turned down.\n"
				+ "Reply with one JSON object and nothing else: {\"moment\": string, \"subject\": string, \"pitches\": [string, string, string]}\n";
	}

	static Pitches parsePitches(String reply) {
		JsonNode root;
		try {
			root = JSON.readTree(stripFence(reply));
		}
		catch (RuntimeException ex) {
			throw new BadReply("not JSON");
		}
		List<String> pitches = new ArrayList<>();
		for (JsonNode pitch : root.path("pitches")) {
			String text = pitch.asString("").strip();
			if (!text.isEmpty() && text.length() <= 2000) {
				pitches.add(text);
			}
		}
		if (pitches.size() < 2) {
			throw new BadReply("fewer than two usable pitches");
		}
		return new Pitches(root.path("moment").asString("").strip(), root.path("subject").asString("").strip(), List.copyOf(pitches));
	}

	/** Rewrites one part of the current prompt by the player's instruction, leaving every other part as it is. */
	public String rewritePart(String lore, CardFacts card, Mode mode, DeckMemory memory, Draft current, Parts parts, String part, String instruction) {
		String system = systemFor(card, false);
		var user = new StringBuilder(userMessage(lore, card, mode, List.of(), null, null, false, false, false, null, List.of(), memory, Direction.NONE));
		user.append("# Current prompt\n\n").append(current.prompt()).append("\n\n# Its parts\n\n");
		for (String name : Parts.NAMES) {
			user.append("- ").append(name).append(": ").append(nullToEmpty(parts.get(name))).append('\n');
		}
		user.append("\n# Task — rewrite one part only\n\nRewrite only the ").append(part).append(" part, following this instruction: ")
				.append(instruction.strip()).append("\nKeep it consistent with the other parts, which stay exactly as they are. Same craft: concrete ")
				.append("nouns, one fact per clause. Reply with one JSON object and nothing else: {\"text\": string}\n");
		String reason = "not JSON";
		for (int attempt = 0; attempt < 2; attempt++) {
			String reply = llm.complete(system, attempt == 0 ? user.toString() : user + "\n# Your previous answer was rejected\n\n" + reason + ". Answer again.\n");
			try {
				String text = JSON.readTree(stripFence(reply)).path("text").asString("").strip();
				if (!text.isEmpty() && text.length() <= MAX_PROMPT) {
					return text;
				}
				reason = "the text was empty or too long";
			}
			catch (RuntimeException ex) {
				reason = "not JSON";
			}
		}
		throw ApiException.unavailable("The rewritten part could not be read (" + reason + "). Try again.");
	}

	/**
	 * The prompt rebuilt from edited parts: the parts in order, then the current prompt's own style line and parameters, so the
	 * --no list and the atmosphere phrase survive an edit.
	 */
	static String assemble(Parts parts, String currentPrompt) {
		var body = new StringBuilder();
		for (String name : Parts.NAMES) {
			String text = blank(parts.get(name));
			if (!text.isEmpty()) {
				body.append(body.isEmpty() ? "" : " ").append(text).append(text.matches(".*[.!?]$") ? "" : ".");
			}
		}
		String current = nullToEmpty(currentPrompt);
		int style = current.toLowerCase(Locale.ROOT).indexOf("painterly digital fantasy illustration");
		int params = current.indexOf(" --");
		String tail = style >= 0 ? current.substring(style) : params >= 0 ? current.substring(params).strip() : "";
		return withAspect(withStyle((body + " " + tail).strip()));
	}

	/** What a render taught: the fixed draft, the causes found, and a lesson for the deck when the cause is general. */
	public record RenderResult(Draft draft, List<String> diagnosis, String lesson) {
	}

	/**
	 * Looks at the player's Midjourney render next to the prompt that made it, names what went wrong and why (the cause, not the
	 * symptom), and writes a fixed prompt. Needs a model that can see images.
	 */
	public RenderResult render(String lore, CardFacts card, Mode mode, List<Pick> others, DeckMemory memory, Draft current, byte[] image,
			String mediaType) {
		String system = systemFor(card, false);
		String user = userMessage(lore, card, mode, others, current, "fix what the render shows went wrong", false, false, false, null, List.of(), memory,
				Direction.NONE) + renderTask();
		Answered answered = answer(system, user, card, mode, lore, null, (sys, ask) -> llm.completeWithImage(sys, ask, image, mediaType));
		List<String> diagnosis = new ArrayList<>();
		String lesson = "";
		try {
			JsonNode root = JSON.readTree(stripFence(answered.reply()));
			for (JsonNode cause : root.path("diagnosis")) {
				String text = cause.asString("").strip();
				if (!text.isEmpty()) {
					diagnosis.add(text);
				}
			}
			lesson = root.path("lesson").asString("").strip();
		}
		catch (RuntimeException ex) {
			// the draft already parsed, so the reply is JSON; a missing diagnosis just stays empty
		}
		return new RenderResult(answered.draft(), List.copyOf(diagnosis), lesson.length() > 400 ? lesson.substring(0, 400) : lesson);
	}

	static String renderTask() {
		return "\n# Task — judge the render, then fix the prompt\n\n"
				+ "The image is the player's Midjourney render of the prompt above. Look at it closely. Compare it with the prompt and with the "
				+ "deck rules: name up to three things that went wrong, each as its cause in the prompt, not just the symptom (for example a "
				+ "negation that drew the thing, too many competing elements, a film name pulling in the stock costume, a missing scale anchor, "
				+ "left/right limb instructions). Then write the fixed prompt: change what caused the failures, keep everything that worked. "
				+ "If a cause would recur on other cards, write it as a one-line lesson for the deck, else leave lesson empty.\n"
				+ "Reply with the usual JSON object plus two more keys: \"diagnosis\": [string] and \"lesson\": string.\n";
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, false);
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, null);
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, List.of());
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, List<ArchiveEntry> anchors) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, anchors, DeckMemory.EMPTY);
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, List<ArchiveEntry> anchors, DeckMemory memory) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, anchors, memory, Direction.NONE);
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, List<ArchiveEntry> anchors, DeckMemory memory, String premise) {
		return userMessage(lore, card, mode, others, previous, instruction, ignoreType, ignoreRulesText, loreOnly, tier, anchors, memory,
				Direction.premise(premise));
	}

	static String userMessage(String lore, CardFacts card, Mode mode, List<Pick> others, Draft previous, String instruction, boolean ignoreType,
			boolean ignoreRulesText, boolean loreOnly, String tier, List<ArchiveEntry> anchors, DeckMemory memory, Direction direction) {
		var out = new StringBuilder();
		out.append("# Deck lore\n\n").append(lore == null || lore.isBlank() ? "(none given: keep the result generic)" : lore.strip()).append("\n\n");
		out.append(memorySection(memory));
		out.append(directionSection(direction));
		boolean refining = previous != null && instruction != null && !instruction.isBlank();
		// A deck whose rules carry their own palette list (a "PALETTES:" section) picks from it; the general keys would compete with it.
		boolean ownPalettes = memory != null && memory.rules() != null && memory.rules().contains("PALETTES:");
		if (!refining && !hasColours(direction) && !ownPalettes) {
			out.append(ColourKeys.section(card, others));
		}
		out.append("# Mode\n\n").append(mode).append(mode == Mode.RESKIN ? " (keep the card's own name)" : " (invent a new name)").append("\n\n");
		if (!blank(tier).isEmpty()) {
			out.append("# Required tier\n\n");
			out.append("The player chose the tier \"").append(blank(tier)).append("\" of the deck lore for this card. Place it there, and write exactly \"")
					.append(blank(tier)).append("\" in the tier field. Design it as a subject of that tier, with what the lore says about it; do not choose another tier.\n\n");
		}
		out.append("# Card\n\n");
		out.append(cardSection(card, mode, ignoreType, ignoreRulesText, loreOnly));
		if (!anchors.isEmpty()) {
			out.append("# Real-art reference anchors — build this card's prompt on top of one of these, mandatory\n\n");
			out.append("These are reverse-engineered prompts from real printed Magic art of other cards in the same mechanical family. ")
					.append("Pick the single closest one below and use its structure as the scaffold for this card's prompt: the same number of ")
					.append("distinct visual elements in the same order (subject/collision device, setting, light source, palette, crop), the same ")
					.append("rough word-count density, the same level of physical specificity (texture, a named light source, a grounded place). ")
					.append("Then replace every content word with something specific to this card — the object, the setting and the signature ")
					.append("detail must all be different from the anchor, only the scaffold is shared. A prompt that is thinner, vaguer or more ")
					.append("abstract than its chosen anchor is a failure; a prompt that copies the anchor's actual imagery onto this card is also ")
					.append("a failure. Match the craft, invent the content.\n\n");
			for (ArchiveEntry anchor : anchors) {
				out.append("- ").append(anchor.register()).append(" / ").append(anchor.subtype()).append(": ").append(anchor.prompt()).append('\n');
			}
			out.append('\n');
		}
		if (!others.isEmpty()) {
			out.append("# Already chosen for other cards in this deck (do not reuse these names, and do not repeat a signature visual below)\n\n");
			for (Pick pick : others) {
				out.append("- ").append(pick.cardName()).append(": ");
				out.append(pick.nickname() == null ? "(kept its name)" : pick.nickname());
				out.append(", ").append(pick.tier() == null || pick.tier().isBlank() ? "no tier" : pick.tier());
				out.append(", signature: ").append(pick.signature() == null || pick.signature().isBlank() ? "(none recorded)" : pick.signature());
				out.append('\n');
			}
			out.append('\n');
		}
		if (previous != null && instruction != null && !instruction.isBlank()) {
			out.append("# Previous result to refine\n\n");
			if (previous.nickname() != null) {
				out.append("Nickname: ").append(previous.nickname()).append('\n');
			}
			out.append("Prompt: ").append(previous.prompt()).append("\n\n");
			out.append("# Change requested\n\n").append(instruction.strip()).append('\n');
		}
		return out.toString();
	}

	/**
	 * The card as the model is allowed to see it. What the player turned off is not sent at all (a model told to ignore text it can read still lets it
	 * steer the result), and with {@code loreOnly} nothing of the card is sent but its creature type. Generation and chat both use this, so they never
	 * disagree about what the printed card is allowed to say.
	 */
	static String cardSection(CardFacts card, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly) {
		var out = new StringBuilder();
		if (loreOnly) {
			// the deck lore and the creature type are all the model gets: nothing else of the printed card can steer the result
			out.append(typeOnly(card)).append('\n');
			out.append("(Everything else about the printed card is withheld on purpose. The subject comes from the deck lore and the type above alone: ")
					.append("invent the name and the character from the lore.)\n\n");
		}
		else {
			// What the player turned off is not sent at all: a model told to ignore text it can read still lets it steer the result.
			if (mode == Mode.NICKNAME) {
				out.append("Name: (withheld on purpose: invent a new name from the deck lore; nothing of the printed name, in words or in imagery, may carry over)\n");
			}
			else {
				out.append("Name: ").append(card.name()).append('\n');
			}
			out.append("Mana cost: ").append(nullToEmpty(card.manaCost())).append('\n');
			if (ignoreType) {
				out.append("Type: (withheld on purpose: the printed type is not binding. Let the deck lore decide entirely what this subject actually is, ")
						.append("character, object, place or effect.)\n");
			}
			else {
				out.append("Type: ").append(nullToEmpty(card.typeLine())).append('\n');
			}
			out.append("Colors: ").append(nullToEmpty(card.colors())).append('\n');
			if (ignoreRulesText) {
				out.append("Rules text: (withheld on purpose: the subject comes from the deck lore and the type alone)\n");
			}
			else {
				// the rules text names its own card ("Whenever Ancient Copper Dragon deals..."), which would give the printed name back
				String text = mode == Mode.NICKNAME ? withoutName(card, nullToEmpty(card.oracleText())) : nullToEmpty(card.oracleText());
				out.append("Rules text: ").append(text).append('\n');
			}
			out.append('\n');
		}
		return out.toString();
	}

	/** The system prompt for the advanced chat: the same card and lore context, but discussing instead of drafting JSON. */
	static String chatSystem(String lore, CardFacts card, Mode mode, boolean ignoreType, boolean ignoreRulesText, Draft current) {
		return chatSystem(lore, card, mode, ignoreType, ignoreRulesText, false, current);
	}

	static String chatSystem(String lore, CardFacts card, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, Draft current) {
		return chatSystem(lore, card, mode, ignoreType, ignoreRulesText, loreOnly, current, DeckMemory.EMPTY);
	}

	/**
	 * The player's own premise for the card, put above the card so it leads the design. It decides who or what the card shows
	 * and the twist; the card's mechanic still decides the moment, and the deck's rules, style and quality bar still apply.
	 */
	/** The player's premise, chosen character and colours, if any, as the sections that lead the design. */
	static String directionSection(Direction direction) {
		if (direction == null) {
			return "";
		}
		var out = new StringBuilder(premiseSection(direction.premise()));
		out.append(colourSection(direction.palette(), direction.background()));
		String character = blank(direction.character());
		if (!character.isEmpty()) {
			String race = blank(direction.race());
			out.append("# The player's chosen character for this card\n\n").append(character).append(race.isEmpty() ? "" : " (" + race + ")")
					.append("\n\nThe card shows this character, in the deck's theme: as the Shadow's own if they are, otherwise as the Ring or ")
					.append("Sauron would twist them, unless the premise says otherwise. If the character library has a locked design for them, ")
					.append("reuse it word for word. Name the card after them in the deck's naming style.\n\n");
		}
		return out.toString();
	}

	/**
	 * The player's colours. The composition is built around them: the background is the field that fills most of the frame, the
	 * palette colours are the light, the materials and the accent, and the hottest accent sits on the signature detail.
	 */
	static String colourSection(List<String> palette, String background) {
		boolean hasPalette = palette != null && !palette.isEmpty();
		String field = blank(background);
		if (!hasPalette && field.isEmpty()) {
			return "";
		}
		var out = new StringBuilder("# The player's colours for this card (build the composition around them)\n\n");
		if (hasPalette) {
			out.append("Palette: ").append(String.join(", ", palette)).append('\n');
		}
		if (!field.isEmpty()) {
			out.append("Background: ").append(field).append('\n');
		}
		out.append("\nThese are saturated colours: keep them vivid and intense in the prompt (glowing, blazing, deep, saturated), never pastel, ")
				.append("washed out or muted. A glowing colour on a dark field is a light source that floods the scene and the air around it, the way ")
				.append("a sickly green glow pours out of Minas Morgul into its valley. ");
		out.append("Design the scene so these colours come from real things in it, not from a tint over the picture. ");
		if (!field.isEmpty()) {
			out.append("The background colour is the field that fills most of the frame: the sky, the ground, the mist, the walls or the water. ");
		}
		if (hasPalette) {
			out.append("The palette colours are the light sources, the subject's materials and the one accent; give them a real warm/cool ")
					.append("contrast against each other and against the background, put the hottest of them on the signature detail, and name ")
					.append("exactly these colours in the prompt's palette clause. ");
		}
		out.append("Choose the setting, the weather, the time of day and the light so these colours occur naturally. Where they conflict with a "
				+ "colour habit in the deck rules, the player's choice wins for this card; the Shadow's ember mark may be any of their warm "
				+ "colours.\n\n");
		return out.toString();
	}

	/** Whether the player picked colours for this card; without them the engine offers a colour key instead. */
	static boolean hasColours(Direction direction) {
		return direction != null && ((direction.palette() != null && !direction.palette().isEmpty()) || !blank(direction.background()).isEmpty());
	}

	static String premiseSection(String premise) {
		if (premise == null || premise.isBlank()) {
			return "";
		}
		return "# The player's premise for this card (build the card on this)\n\n" + premise.strip() + "\n\n"
				+ "This premise decides who or what the card shows and its twist, and it wins over the deck's character order and over the "
				+ "named characters listed for other cards. Read it generously: design the strongest version of it that fits the deck's theme. "
				+ "The card's own mechanic still decides the moment that is shown, and the deck rules, style, quality bar and closing suffix "
				+ "still apply. Name the card from the premise in the deck's naming style.\n\n";
	}

	/**
	 * What the deck remembers, for the model: the player's standing rules, lessons from earlier renders, and designs already
	 * approved on other cards. Empty when the deck remembers nothing.
	 */
	static String memorySection(DeckMemory memory) {
		if (memory == null || memory.isEmpty()) {
			return "";
		}
		var out = new StringBuilder();
		if (memory.rules() != null && !memory.rules().isBlank()) {
			out.append("# Deck rules (the player's standing rules for this deck's art: follow every one; they override general habits)\n\n")
					.append(memory.rules().strip()).append("\n\n");
		}
		if (!memory.lessons().isEmpty()) {
			out.append("# Lessons from earlier renders (what went wrong before and the fix that worked: apply them so it does not happen again)\n\n");
			for (String lesson : memory.lessons()) {
				out.append("- ").append(lesson.strip()).append('\n');
			}
			out.append('\n');
		}
		if (!memory.characters().isEmpty()) {
			out.append("# Character library (locked designs. Whenever this card shows one of these characters, reuse the design word for ")
					.append("word and change only pose, action and setting)\n\n");
			for (LibraryCharacter character : memory.characters()) {
				out.append("- ").append(character.name());
				if (character.race() != null && !character.race().isBlank()) {
					out.append(" (").append(character.race().strip()).append(')');
				}
				out.append(": ").append(nullToEmpty(character.design()).strip()).append('\n');
			}
			out.append('\n');
		}
		if (!memory.thread().isEmpty()) {
			out.append("# This card so far (oldest first: what the player asked for, picked, changed and turned down. Do not repeat a ")
					.append("turned-down result or anything the player said was wrong; build on what they asked for)\n\n");
			for (CardNote note : memory.thread()) {
				out.append("- ").append(noteLabel(note.kind())).append(": ").append(note.note().strip());
				if (note.prompt() != null && !note.prompt().isBlank()) {
					out.append(" [prompt then: ").append(abbreviate(note.prompt().strip(), 400)).append(']');
				}
				out.append('\n');
			}
			out.append('\n');
		}
		if (!memory.designs().isEmpty()) {
			out.append("# Approved designs on other cards (the player confirmed these renders. When the same character, creature, place or ")
					.append("object appears on this card, reuse its physical description from that prompt word for word, and change only ")
					.append("pose, action and setting. Never copy a design onto a different subject.)\n\n");
			for (Design design : memory.designs()) {
				out.append("- ").append(design.cardName());
				if (design.nickname() != null) {
					out.append(" (").append(design.nickname()).append(')');
				}
				out.append(": ").append(nullToEmpty(design.who())).append(". Prompt: ").append(nullToEmpty(design.prompt())).append('\n');
			}
			out.append('\n');
		}
		return out.toString();
	}

	static String chatSystem(String lore, CardFacts card, Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, Draft current,
			DeckMemory memory) {
		var out = new StringBuilder();
		out.append("You help design the art direction for one Magic: The Gathering proxy card before any change is committed. ")
				.append("Discuss ideas, answer questions, and suggest concrete directions in plain conversational replies — a few sentences, ")
				.append("never a finished Midjourney prompt or JSON. When the player seems settled on a direction, say so plainly and name the ")
				.append("single change they should commit; the actual prompt is only written once they commit that refinement separately.\n\n");
		out.append("# Deck lore\n\n").append(lore == null || lore.isBlank() ? "(none given: keep ideas generic)" : lore.strip()).append("\n\n");
		out.append(memorySection(memory));
		out.append("# Card\n\n");
		out.append(cardSection(card, mode, ignoreType, ignoreRulesText, loreOnly));
		out.append("Mode: ").append(mode).append(mode == Mode.RESKIN ? " (keeps the card's own name)" : " (invents a new name)").append('\n');
		if (current != null) {
			out.append("\n# Currently committed result\n\n");
			if (current.nickname() != null) {
				out.append("Nickname: ").append(current.nickname()).append('\n');
			}
			out.append("Who: ").append(current.character().who()).append('\n');
			out.append("Prompt: ").append(current.prompt()).append('\n');
		}
		return out.toString();
	}

	/**
	 * All that "lore only" lets the model know of a card: its creature type, or for a card that is not a creature its plain card type. Supertypes such as
	 * Legendary are dropped.
	 */
	static String typeOnly(CardFacts card) {
		String[] parts = nullToEmpty(card.typeLine()).split("\\s[\u2014\u2013-]\\s", 2);
		String main = parts[0].strip();
		String subtypes = parts.length > 1 ? parts[1].strip() : "";
		if (main.contains("Creature")) {
			return "Creature type: " + (subtypes.isEmpty() ? "creature" : subtypes);
		}
		String kind = main.replaceAll("\\b(Legendary|Basic|Snow|World|Tribal|Kindred|Token)\\b", "").replaceAll("\\s{2,}", " ").strip();
		return "Card type: " + (kind.isEmpty() ? main : kind) + (subtypes.isEmpty() ? "" : " (" + subtypes + ")");
	}

	/** The text with the card's printed name (and its front face, for a two-faced card) replaced by "this card". */
	static String withoutName(CardFacts card, String text) {
		String result = text;
		if (card.name() != null && !card.name().isBlank()) {
			result = Pattern.compile(Pattern.quote(card.name()), Pattern.CASE_INSENSITIVE).matcher(result).replaceAll("this card");
			int slash = card.name().indexOf(" // ");
			if (slash > 0) {
				result = Pattern.compile(Pattern.quote(card.name().substring(0, slash)), Pattern.CASE_INSENSITIVE).matcher(result).replaceAll("this card");
			}
		}
		return result;
	}

	static Draft parse(String reply, Mode mode) {
		JsonNode root;
		try {
			root = JSON.readTree(stripFence(reply));
		}
		catch (RuntimeException ex) {
			throw new BadReply("not JSON");
		}
		JsonNode character = root.path("character");
		String prompt = root.path("prompt").asString("").strip();
		String who = character.path("who").asString("").strip();
		if (prompt.isEmpty() || prompt.length() > MAX_PROMPT) {
			throw new BadReply("no usable prompt");
		}
		if (who.isEmpty()) {
			throw new BadReply("no character");
		}
		String nickname = null;
		if (mode == Mode.NICKNAME) {
			nickname = root.path("nickname").asString("").strip();
			if (nickname.isEmpty() || nickname.length() > MAX_NICKNAME) {
				throw new BadReply("no usable nickname");
			}
		}
		String tier = character.path("tier").asString("").strip();
		String race = character.path("race").asString("").strip();
		String role = character.path("role").asString("").strip();
		String signature = character.path("signature").asString("").strip();
		for (String field : new String[] { tier, who, race, role, signature }) {
			if (field.length() > MAX_FIELD) {
				throw new BadReply("a field is too long");
			}
		}
		return new Draft(nickname, new Character(tier, who, race, role, signature), withAspect(withStyle(prompt)), partsOf(root.path("parts")));
	}

	/** The prompt's parts when the answer gave them (at least the design), else null. */
	static Parts partsOf(JsonNode node) {
		if (node == null || !node.isObject()) {
			return null;
		}
		String[] values = new String[Parts.NAMES.size()];
		for (int i = 0; i < values.length; i++) {
			String text = node.path(Parts.NAMES.get(i)).asString("").strip();
			values[i] = text.length() > MAX_PROMPT ? text.substring(0, MAX_PROMPT) : text;
		}
		if (values[0].isEmpty()) {
			return null;
		}
		return new Parts(values[0], values[1], values[2], values[3], values[4], values[5]);
	}

	/**
	 * Why an answer is refused, as a sentence the model can act on, or null when it is fine. Three things are refused: the printed card showing through, a
	 * word the lore invented standing in the prompt (the generator cannot read it), and a rule of the lore restated as a sentence of the prompt.
	 */
	static String problemWith(CardFacts card, Mode mode, Draft draft, List<String> reportedTerms, String lore) {
		return problemWith(card, mode, draft, reportedTerms, lore, null);
	}

	static String problemWith(CardFacts card, Mode mode, Draft draft, List<String> reportedTerms, String lore, String tier) {
		if (!blank(tier).isEmpty()) {
			String given = draft.character() == null ? "" : blank(draft.character().tier());
			if (!given.toLowerCase(Locale.ROOT).contains(blank(tier).toLowerCase(Locale.ROOT))) {
				return "the player chose the tier \"" + blank(tier) + "\" but the tier field says \"" + given + "\": place the card in that tier and write exactly that";
			}
		}
		String echo = echoOfPrintedName(card, mode, draft, lore);
		if (echo != null) {
			return "the nickname or prompt repeats \"" + echo + "\" from the printed card name, and nothing of the printed name may carry over: invent from the lore";
		}
		String body = bodyOf(draft.prompt());
		// A canon setting's names (Sauron, Gandalf, Mordor) are known to the image generator, so they may stay in the prompt; only an
		// invented lore's words mean nothing to it. The beast checks below are that invented lore's own rules, so they go with it.
		if (!canonLore(lore)) {
			for (String term : loreTerms(draft, reportedTerms, lore)) {
				if (containsPhrase(body, term)) {
					return "the prompt uses the lore word \"" + term + "\", which the image generator cannot read: describe what it looks like instead";
				}
			}
			String misplaced = humanThingOnABeast(body);
			if (misplaced != null) {
				return "the prompt has a beast with \"" + misplaced + "\": a dragon or beast never reads, writes or studies, and nothing human-made (a brazier, lantern, candle or torch) lights its scene: show what it physically does in a place from the lore";
			}
			String audience = audienceOfBeasts(body);
			if (audience != null) {
				return "the prompt gives a dragon an audience (\"" + audience + "\"): the creature stands alone with at most one reactor, and the lore has no lesser kin to invent";
			}
		}
		int words = body.isBlank() ? 0 : body.strip().split("\\s+").length;
		if (words > MAX_WORDS) {
			return "the prompt is " + words + " words: cut it to about " + TARGET_WORDS + ", keeping every countable design detail and the one signature detail";
		}
		String duplicated = restatedProhibition(draft.prompt());
		if (duplicated != null) {
			return "the prompt states \"" + duplicated + "\" as a rule in its sentences: prohibitions belong only in the --no list, and the sentences describe what is seen";
		}
		return null;
	}

	private static final Pattern BEAST = Pattern.compile("(?i)\\b(dragon|wyrm|drake|wyvern)s?\\b");
	private static final Pattern HUMAN_THING = Pattern.compile("(?i)\\b(scrolls?|books?|tomes?|quill|desk|wheelbarrow|reading|reads|writing|writes|studying|braziers?|lanterns?|candles?|torch(?:es)?)\\b");

	/** A locked character design with pose, setting, light, palette and framing runs to about 200 words; past this it is padding. */
	private static final int MAX_WORDS = 240;
	private static final int TARGET_WORDS = 200;

	/** True when the lore draws on a real franchise (its digest names a canon source), whose names the image generator knows. */
	static boolean canonLore(String lore) {
		return lore != null && lore.contains("Canon source:");
	}
	private static final Pattern AUDIENCE = Pattern.compile("(?i)\\b(two|three|four|five|six|seven|several|many|a crowd of|rows? of|dozens? of|a dozen)\\s+(smaller|lesser|small|tiny|little|younger|lower)\\b");

	/** A crowd of smaller creatures around a dragon or other beast ("five smaller drakes ... watching"), or null. */
	static String audienceOfBeasts(String body) {
		if (body == null || !BEAST.matcher(body).find()) {
			return null;
		}
		var found = AUDIENCE.matcher(body);
		return found.find() ? found.group() : null;
	}

	/** A human pastime or prop (scrolls, books, a desk, a wheelbarrow) in a prompt that is about a dragon or other beast, or null. */
	static String humanThingOnABeast(String body) {
		if (body == null || !BEAST.matcher(body).find()) {
			return null;
		}
		var found = HUMAN_THING.matcher(body);
		return found.find() ? found.group() : null;
	}

	/** The sentence part of a prompt: everything before the first parameter. */
	static String bodyOf(String prompt) {
		String text = prompt == null ? "" : prompt;
		int parameters = text.indexOf(" --");
		return parameters < 0 ? text : text.substring(0, parameters);
	}

	/** True when {@code text} has {@code phrase} as whole words, ignoring case. */
	private static boolean containsPhrase(String text, String phrase) {
		return Pattern.compile("(?<![\\p{L}])" + Pattern.quote(phrase) + "(?![\\p{L}])", Pattern.CASE_INSENSITIVE).matcher(text).find();
	}

	/** The model's own list of the lore's invented words it used, or none when the answer does not have one. */
	static List<String> loreTermsOf(String reply) {
		List<String> terms = new ArrayList<>();
		try {
			for (JsonNode term : JSON.readTree(stripFence(reply)).path("loreTerms")) {
				String text = term.asString("").strip();
				if (!text.isEmpty() && text.length() <= 60) {
					terms.add(text);
				}
			}
		}
		catch (RuntimeException ex) {
			// no usable list: the checks that need none still run
		}
		return terms;
	}

	/**
	 * The lore's invented words that must not stand in the prompt: those the model reported plus the capitalised words of its own character fields, kept
	 * only when the lore really uses them as names (written with a capital, and never as an ordinary lowercase word, so "Metal" the material is not one).
	 */
	static List<String> loreTerms(Draft draft, List<String> reported, String lore) {
		List<String> candidates = new ArrayList<>(reported);
		var fields = draft.character();
		if (fields != null) {
			for (String field : new String[] { fields.tier(), fields.who(), fields.race(), fields.role(), fields.signature() }) {
				for (String word : nullToEmpty(field).split("[^\\p{L}'-]+")) {
					if (word.length() >= 4 && java.lang.Character.isUpperCase(word.charAt(0))) {
						candidates.add(word);
					}
				}
			}
		}
		List<String> terms = new ArrayList<>();
		for (String candidate : candidates) {
			if (isLoreName(candidate, lore) && terms.stream().noneMatch(candidate::equalsIgnoreCase)) {
				terms.add(candidate);
			}
		}
		return terms;
	}

	/** A name the lore invented: written exactly so in the lore, and never as the same word in lowercase. */
	static boolean isLoreName(String term, String lore) {
		if (lore == null || lore.isBlank() || term == null || term.length() < 3 || !lore.contains(term)) {
			return false;
		}
		return !Pattern.compile("(?<![\\p{L}])" + Pattern.quote(term.toLowerCase(Locale.ROOT)) + "(?![\\p{L}])").matcher(lore).find();
	}

	/**
	 * A term of the --no list that the sentences also say with "no", "never" or "without" ("no humanoid features, no armor plating"). Returns the offending
	 * phrase, or null.
	 */
	static String restatedProhibition(String prompt) {
		String text = prompt == null ? "" : prompt;
		int no = text.indexOf(" --no ");
		if (no < 0) {
			return null;
		}
		String body = bodyOf(text);
		String list = text.substring(no + 6);
		int next = list.indexOf(" --");
		for (String term : (next < 0 ? list : list.substring(0, next)).split(",")) {
			String clean = term.strip().toLowerCase(Locale.ROOT);
			if (clean.length() >= 4) {
				var found = Pattern.compile("\\b(no|never|without)\\s+" + Pattern.quote(clean) + "\\b", Pattern.CASE_INSENSITIVE).matcher(body);
				if (found.find()) {
					return found.group();
				}
			}
		}
		return null;
	}

	/**
	 * In NICKNAME mode nothing of the printed name may carry over. Returns the word that gives it away, or null when the answer is clear of it: a
	 * distinctive word of the printed name in the nickname, the whole printed name in the prompt, or one of its distinctive words in the prompt when the
	 * lore itself does not use that word (so a hide called "copper" because the card is "Copper Dragon" is caught, but one the lore calls copper is not).
	 */
	static String echoOfPrintedName(CardFacts card, Mode mode, Draft draft, String lore) {
		if (mode != Mode.NICKNAME || card.name() == null || card.name().isBlank()) {
			return null;
		}
		String name = card.name().toLowerCase(Locale.ROOT).strip();
		String prompt = draft.prompt() == null ? "" : draft.prompt().toLowerCase(Locale.ROOT);
		if (prompt.contains(name)) {
			return name;
		}
		String nickname = draft.nickname() == null ? "" : draft.nickname().toLowerCase(Locale.ROOT);
		String body = bodyOf(prompt);
		String loreText = lore == null ? "" : lore.toLowerCase(Locale.ROOT);
		String type = nullToEmpty(card.typeLine()).toLowerCase(Locale.ROOT);
		for (String word : name.split("[^a-z]+")) {
			if (word.length() < 4 || FILLER.contains(word)) {
				continue;
			}
			// a creature type in the type line ("Dragon") is what the card is, not imagery from its name: the prompt may say it
			boolean inType = Pattern.compile("(?<![a-z])" + Pattern.quote(word) + "s?(?![a-z])").matcher(type).find();
			Pattern whole = Pattern.compile("(?<![a-z])" + Pattern.quote(word) + "s?(?![a-z])");
			if (whole.matcher(nickname).find() || (!inType && whole.matcher(body).find() && !whole.matcher(loreText).find())) {
				return word;
			}
		}
		return null;
	}

	static String echoOfPrintedName(CardFacts card, Mode mode, Draft draft) {
		return echoOfPrintedName(card, mode, draft, "");
	}

	/** The card-art style line every prompt carries before its parameters. Without it Midjourney drifts toward photos and film stills. */
	static final String STYLE = "Painterly digital fantasy illustration, Magic: The Gathering card art style";

	/**
	 * Puts the style line in front of the parameters when the reply left it out, so every prompt reads as Magic card art
	 * whatever the model remembered. A reply that already has it (with its own atmosphere phrase) is left alone, and so is
	 * one that carries a deck's own medium line ("Oil painting, visible brushwork."): a deck whose rules replace the general
	 * style line must not get both.
	 */
	static String withStyle(String prompt) {
		String lower = prompt.toLowerCase(Locale.ROOT);
		if (lower.contains("magic: the gathering card art style") || lower.contains("visible brushwork")) {
			return prompt;
		}
		int params = prompt.indexOf(" --");
		String text = (params < 0 ? prompt : prompt.substring(0, params)).strip().replaceAll("[,;]+$", "");
		String rest = params < 0 ? "" : prompt.substring(params);
		return text + (text.endsWith(".") ? " " : ". ") + STYLE + ", high detail" + rest;
	}

	/** Every card is printed 5:7, so a reply that forgot the ratio gets it here instead of depending on the model. */
	static String withAspect(String prompt) {
		// A comma or semicolon left in front of a parameter is the model's habit, and Midjourney reads it as part of the text.
		String tidy = prompt.replaceAll("[,;]\\s*(?=--)", " ").replaceAll("\\s{2,}", " ");
		String withRatio = tidy.contains("--ar ") ? tidy : tidy + " --ar 5:7";
		// the closing suffix always has a --no list: a model that left it out gets the plain one instead of none
		return withRatio.contains("--no ") ? withRatio : withRatio + " --no text, watermark, signature";
	}

	/** What keeps Midjourney from framing a character as a portrait. */
	static final String FRAMING_NO = "close-up, portrait crop, cropped head";

	/**
	 * A creature or planeswalker card is printed full art, with the text box over the bottom 40 percent, so a figure framed as
	 * a portrait disappears under it. Its --no list always carries the close-up terms, whatever the model remembered.
	 * Added after the checks, so a prompt that also says "never a close-up" in its sentences is not rejected for it.
	 */
	static String withFraming(String prompt, String typeLine) {
		String type = nullToEmpty(typeLine).toLowerCase(Locale.ROOT);
		if (!type.contains("creature") && !type.contains("planeswalker")) {
			return prompt;
		}
		if (prompt.toLowerCase(Locale.ROOT).contains("close-up")) {
			return prompt;
		}
		return withNo(prompt, FRAMING_NO);
	}

	/** What keeps Midjourney from greying a card out. */
	static final String VIVID_NO = "muted colors, desaturated, washed out";

	/**
	 * Every card's --no list carries the muted-colour terms, so the deck does not drift into flat, pale pictures. Only the
	 * terms the prompt does not already have are added, so a model that wrote one of them does not get it twice.
	 */
	static String withVividColour(String prompt) {
		String lower = prompt.toLowerCase(Locale.ROOT);
		String missing = Arrays.stream(VIVID_NO.split(", ")).filter(term -> !lower.contains(term)).collect(Collectors.joining(", "));
		return missing.isEmpty() ? prompt : withNo(prompt, missing);
	}

	/** Adds terms to the end of the prompt's --no list, or starts one. */
	static String withNo(String prompt, String terms) {
		int no = prompt.indexOf(" --no ");
		if (no < 0) {
			return prompt + " --no " + terms;
		}
		int end = prompt.indexOf(" --", no + 6);
		String list = (end < 0 ? prompt.substring(no + 6) : prompt.substring(no + 6, end)).strip().replaceAll("[,;]+$", "");
		return prompt.substring(0, no) + " --no " + list + ", " + terms + (end < 0 ? "" : prompt.substring(end));
	}

	static String noteLabel(String kind) {
		return switch (kind) {
			case "PREMISE" -> "Asked for";
			case "PITCH" -> "Picked the pitch";
			case "REFINE" -> "Asked to change";
			case "REJECT" -> "Turned down, because";
			case "RENDER" -> "The render showed";
			case "EDIT" -> "Edited by hand";
			default -> kind;
		};
	}

	static String abbreviate(String text, int max) {
		return text.length() <= max ? text : text.substring(0, max) + "…";
	}

	/** Models sometimes wrap JSON in a code fence even when told not to. */
	static String stripFence(String reply) {
		String text = reply == null ? "" : reply.strip();
		if (text.startsWith("```")) {
			int firstBreak = text.indexOf('\n');
			int close = text.lastIndexOf("```");
			if (firstBreak > 0 && close > firstBreak) {
				text = text.substring(firstBreak + 1, close).strip();
			}
		}
		return text;
	}

	private static String blank(String value) {
		return value == null ? "" : value.strip();
	}

	private static String nullToEmpty(String value) {
		return value == null ? "" : value;
	}
}
