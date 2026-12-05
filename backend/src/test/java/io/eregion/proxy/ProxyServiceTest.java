package io.eregion.proxy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import io.eregion.card.Card;
import io.eregion.card.CardRepository;
import io.eregion.common.ApiException;
import io.eregion.proxy.ProxyDtos.CardNote;
import io.eregion.proxy.ProxyDtos.Character;
import io.eregion.proxy.ProxyDtos.Design;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Generation;
import io.eregion.proxy.ProxyDtos.Direction;
import io.eregion.proxy.ProxyDtos.Lesson;
import io.eregion.proxy.ProxyDtos.LibraryCharacter;
import io.eregion.proxy.ProxyDtos.Parts;
import io.eregion.proxy.ProxyDtos.Lore;
import io.eregion.proxy.ProxyDtos.Mode;
import io.eregion.proxy.ProxyDtos.Pick;
import io.eregion.proxy.ProxyDtos.Treatment;

class ProxyServiceTest {

	static final UUID USER = UUID.randomUUID();
	static final UUID STRANGER = UUID.randomUUID();
	static final UUID DECK = UUID.randomUUID();
	static final UUID CARD = UUID.randomUUID();

	/** An in-memory stand-in for the tables. */
	static class MemoryRepository extends ProxyRepository {

		Lore lore = new Lore("THE LORE", "--ar 5:7");
		UUID treatmentId;
		Mode mode;
		UUID current;
		boolean confirmed;
		String artRules;
		final List<Lesson> lessonList = new ArrayList<>();
		List<Design> designList = List.of();
		final List<CardNote> noteList = new ArrayList<>();
		final List<LibraryCharacter> library = new ArrayList<>();
		final List<Generation> generations = new ArrayList<>();

		MemoryRepository() {
			super(null);
		}

		@Override
		public boolean ownsDeck(UUID deckId, UUID userId) {
			return deckId.equals(DECK) && userId.equals(USER);
		}

		@Override
		public Lore lore(UUID deckId) {
			return lore;
		}

		@Override
		public void saveLore(UUID deckId, String l, String params) {
			lore = new Lore(l, params);
		}

		@Override
		public Optional<Treatment> treatment(UUID deckId, UUID cardId, int copy) {
			if (treatmentId == null) {
				return Optional.empty();
			}
			Generation now = generations.stream().filter(g -> g.id().equals(current)).findFirst().orElse(null);
			return Optional.of(new Treatment(treatmentId, cardId, mode, current, now, confirmed));
		}

		@Override
		public UUID record(UUID deckId, UUID cardId, int copy, Mode m, String instruction, Draft draft, String model) {
			UUID treatment = upsertTreatment(deckId, cardId, copy, m);
			UUID generation = insertGeneration(treatment, instruction, draft, model);
			setCurrent(treatment, generation);
			return generation;
		}

		@Override
		public UUID upsertTreatment(UUID deckId, UUID cardId, int copy, Mode m) {
			if (treatmentId == null) {
				treatmentId = UUID.randomUUID();
			}
			mode = m;
			return treatmentId;
		}

		@Override
		public void addNote(UUID deckId, UUID cardId, int copy, String kind, String note, String prompt) {
			noteList.add(new CardNote(kind, note, prompt, Instant.now()));
		}

		@Override
		public List<CardNote> notes(UUID deckId, UUID cardId, int copy, int limit) {
			return List.copyOf(noteList.subList(Math.max(0, noteList.size() - limit), noteList.size()));
		}

		@Override
		public List<String> recurringReasons(UUID deckId, int minCount) {
			var counts = new java.util.LinkedHashMap<String, Integer>();
			noteList.stream().filter(n -> n.kind().equals("REJECT")).forEach(n -> counts.merge(n.note(), 1, Integer::sum));
			return counts.entrySet().stream().filter(e -> e.getValue() >= minCount).map(java.util.Map.Entry::getKey).toList();
		}

		@Override
		public List<LibraryCharacter> characters(UUID deckId) {
			return List.copyOf(library);
		}

		@Override
		public void saveCharacter(UUID deckId, String name, String race, String design) {
			library.removeIf(c -> c.name().equalsIgnoreCase(name));
			library.add(new LibraryCharacter(UUID.randomUUID(), name, race, design));
		}

		@Override
		public boolean deleteCharacter(UUID deckId, UUID characterId) {
			return library.removeIf(c -> c.id().equals(characterId));
		}

		@Override
		public UUID insertGeneration(UUID treatment, String instruction, Draft draft, String model) {
			var gen = new Generation(UUID.randomUUID(), Instant.now(), instruction, draft.nickname(), draft.character(), draft.prompt(), model,
					draft.parts());
			generations.add(gen);
			return gen.id();
		}

		@Override
		public void setCurrent(UUID treatment, UUID generationId) {
			current = generationId;
			confirmed = false;
		}

		@Override
		public void confirm(UUID treatment, boolean c) {
			confirmed = c;
		}

		@Override
		public String artRules(UUID deckId) {
			return artRules;
		}

		@Override
		public void saveArtRules(UUID deckId, String rules) {
			artRules = rules;
		}

		@Override
		public List<Lesson> lessons(UUID deckId) {
			return List.copyOf(lessonList);
		}

		@Override
		public void addLesson(UUID deckId, String lesson) {
			lessonList.add(new Lesson(UUID.randomUUID(), lesson, Instant.now()));
		}

		@Override
		public boolean deleteLesson(UUID deckId, UUID lessonId) {
			return lessonList.removeIf(l -> l.id().equals(lessonId));
		}

		@Override
		public List<Design> designs(UUID deckId, UUID exceptCardId, int exceptCopy, int limit) {
			return designList;
		}

		@Override
		public boolean generationBelongs(UUID treatment, UUID generationId) {
			return treatment.equals(treatmentId) && generations.stream().anyMatch(g -> g.id().equals(generationId));
		}

		@Override
		public List<Generation> history(UUID treatment) {
			var copy = new ArrayList<>(generations);
			java.util.Collections.reverse(copy);
			return copy;
		}

		@Override
		public List<Pick> picks(UUID deckId, UUID exceptCardId, int exceptCopy) {
			return List.of(new Pick("Other Card", "Other Name", "Aelathir", "a bent iron crown"));
		}
	}

	static class OneCard extends CardRepository {

		OneCard() {
			super(null);
		}

		@Override
		public Optional<Card> findById(UUID id) {
			if (!id.equals(CARD)) {
				return Optional.empty();
			}
			return Optional.of(new Card(CARD, UUID.randomUUID(), "Esper Sentinel", "{W}", 1, "Artifact Creature - Human Soldier", "Creature", "W", "W",
					"Whenever an opponent casts...", "mh2", "Modern Horizons 2", "1", "rare", "Artist", 1.0, null, null, null, "legal"));
		}
	}

	/** Replies with a new nickname each call, and remembers the last request. */
	static class Counting implements LlmClient {

		int calls;
		String lastUser;

		@Override
		public String complete(String system, String user) {
			calls++;
			lastUser = user;
			return "{\"nickname\":\"Name" + calls + "\",\"character\":{\"tier\":\"T\",\"who\":\"w\",\"race\":\"r\",\"role\":\"o\",\"signature\":\"s\"},\"prompt\":\"prompt " + calls + "\"}";
		}

		@Override
		public String modelName() {
			return "fake";
		}
	}

	MemoryRepository repo = new MemoryRepository();
	Counting llm = new Counting();
	ProxyService service = new ProxyService(repo, new OneCard(), new ProxyPromptService(llm), llm);

	@Test
	void theDecksRulesLessonsAndApprovedDesignsReachTheModel() {
		service.saveArtRules(USER, DECK, "Never add --v.\nLands use --ar 5:7.");
		service.addLesson(USER, DECK, "Too gigantic: state human size and add --no giant.");
		repo.designList = List.of(new Design("Sol Ring", "The Ring of Thror", "a dwarf king's ring", "a gold ring on a stone plinth"));

		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThat(llm.lastUser).contains("# Deck rules").contains("Never add --v.")
				.contains("# Lessons from earlier renders").contains("state human size")
				.contains("# Approved designs").contains("The Ring of Thror").contains("a gold ring on a stone plinth");
	}

	@Test
	void aRejectionReasonIsKeptWithTheTurnedDownPromptAndSentNextTime() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);
		String first = repo.treatment(DECK, CARD, 1).orElseThrow().current().prompt();

		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false, false, null, false, Direction.NONE, "too generic");

		assertThat(repo.noteList).anySatisfy(n -> {
			assertThat(n.kind()).isEqualTo("REJECT");
			assertThat(n.note()).isEqualTo("too generic");
			assertThat(n.prompt()).isEqualTo(first);
		});
		assertThat(llm.lastUser).contains("# This card so far").contains("Turned down, because: too generic");
	}

	@Test
	void aChosenCharacterAndAPickedPitchReachTheModelAndTheThread() {
		Treatment t = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false, false, null, false,
				new Direction("cold and cruel", "Thranduil", "Elves", "Thranduil on an antlered throne in a dead wood"), null);

		assertThat(llm.lastUser).contains("# The player's chosen character for this card").contains("Thranduil (Elves)")
				.contains("the pitch the player picked").contains("antlered throne");
		assertThat(t.current().instruction()).startsWith("Pitch: ");
		assertThat(repo.noteList).extracting(CardNote::kind).contains("PREMISE", "PITCH");
	}

	@Test
	void theChosenColoursGoIntoTheCardsThread() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false, false, null, false,
				new Direction(null, null, null, null, List.of("Lórien gold", "silver-white"), "deep night blue"), null);

		assertThat(repo.noteList).anySatisfy(n -> assertThat(n.note()).isEqualTo("Colours: Lórien gold, silver-white on deep night blue"));
	}

	@Test
	void aRecurringReasonIsOfferedAsALessonUntilOneSaysIt() {
		for (int i = 0; i < ProxyService.RECURRING; i++) {
			repo.addNote(DECK, CARD, 1, "REJECT", "too film-like", "p");
		}
		assertThat(service.artMemory(USER, DECK).recurringReasons()).containsExactly("too film-like");

		service.addLesson(USER, DECK, "Too film-like: one clause of likeness, then the twist.");
		assertThat(service.artMemory(USER, DECK).recurringReasons()).isEmpty();
	}

	@Test
	void theLibraryKeepsOneDesignPerNameAndGoesWithEveryRequest() {
		service.saveCharacter(USER, DECK, "Gríma", "Men", "a pallid stooped man in black");
		var memory = service.saveCharacter(USER, DECK, "gríma", "Men", "a pallid stooped man in a raven-feather collar");

		assertThat(memory.characters()).extracting(LibraryCharacter::design).containsExactly("a pallid stooped man in a raven-feather collar");
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);
		assertThat(llm.lastUser).contains("# Character library").contains("raven-feather collar");

		assertThat(service.deleteCharacter(USER, DECK, memory.characters().get(0).id()).characters()).isEmpty();
	}

	@Test
	void editingThePartsKeepsTheStyleLineAndParameters() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		Treatment edited = service.editParts(USER, DECK, CARD, 1, new Parts("a pale elf king", "seated", "a dead wood", "", "", "low camera"));

		assertThat(edited.current().prompt()).startsWith("a pale elf king. seated. a dead wood. low camera.")
				.contains("Magic: The Gathering card art style").endsWith("--ar 5:7 --no text, watermark, signature, close-up, portrait crop, cropped head, muted colors, desaturated, washed out");
		assertThat(edited.current().instruction()).isEqualTo("Edited by hand");
	}

	@Test
	void aPromptWithoutPartsCannotBeRewrittenPartByPart() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThatThrownBy(() -> service.rewritePart(USER, DECK, CARD, 1, "pose", "kneeling")).isInstanceOf(ApiException.class)
				.hasMessageContaining("Generate again");
	}

	@Test
	void aPremiseReachesTheModelAndIsKeptInTheHistory() {
		Treatment treatment = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false, false, null, false, "a dark Thranduil");

		assertThat(llm.lastUser).contains("a dark Thranduil");
		assertThat(treatment.current().instruction()).isEqualTo("Premise: a dark Thranduil");
	}

	@Test
	void leavingTheLoreOutAlsoLeavesOutApprovedDesignsButKeepsTheRules() {
		service.saveArtRules(USER, DECK, "Never add --v.");
		repo.designList = List.of(new Design("Sol Ring", null, "w", "a gold ring"));

		service.generate(USER, DECK, CARD, 1, Mode.RESKIN, null, false, false, false, null, true);

		assertThat(llm.lastUser).contains("Never add --v.").doesNotContain("# Approved designs");
	}

	@Test
	void confirmingApprovesTheCurrentDesignAndANewGenerationClearsIt() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThat(service.confirm(USER, DECK, CARD, 1, true).confirmed()).isTrue();
		assertThat(service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, "darker", false, false).confirmed()).isFalse();
	}

	@Test
	void confirmingNeedsAnExistingProxy() {
		assertThatThrownBy(() -> service.confirm(USER, DECK, CARD, 1, true)).isInstanceOf(ApiException.class);
	}

	@Test
	void lessonsCanBeAddedAndRemovedButNotPastTheLimit() {
		var memory = service.addLesson(USER, DECK, "one");
		assertThat(memory.lessons()).extracting(Lesson::lesson).containsExactly("one");

		memory = service.deleteLesson(USER, DECK, memory.lessons().get(0).id());
		assertThat(memory.lessons()).isEmpty();

		for (int i = 0; i < ProxyService.MAX_LESSONS; i++) {
			service.addLesson(USER, DECK, "lesson " + i);
		}
		assertThatThrownBy(() -> service.addLesson(USER, DECK, "one too many")).isInstanceOf(ApiException.class);
	}

	@Test
	void aStrangerCannotReadOrChangeTheArtMemory() {
		assertThatThrownBy(() -> service.artMemory(STRANGER, DECK)).isInstanceOf(ApiException.class);
		assertThatThrownBy(() -> service.saveArtRules(STRANGER, DECK, "x")).isInstanceOf(ApiException.class);
	}

	@Test
	void firstGenerationCreatesTheTreatmentAndMakesItCurrent() {
		Treatment treatment = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThat(treatment.mode()).isEqualTo(Mode.NICKNAME);
		assertThat(treatment.current().nickname()).isEqualTo("Name1");
		assertThat(treatment.currentGenerationId()).isEqualTo(treatment.current().id());
		assertThat(llm.lastUser).contains("THE LORE").contains("Other Name");
	}

	@Test
	void refiningSendsThePreviousResultAndKeepsBothInHistory() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		Treatment refined = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, "make the armor darker", false, false);

		assertThat(llm.lastUser).contains("prompt 1").contains("make the armor darker");
		assertThat(refined.current().prompt()).isEqualTo("prompt 2. Painterly digital fantasy illustration, Magic: The Gathering card art style, high detail --ar 5:7 --no text, watermark, signature, close-up, portrait crop, cropped head, muted colors, desaturated, washed out");
		assertThat(service.history(USER, DECK, CARD, 1)).extracting(Generation::prompt).containsExactly("prompt 2. Painterly digital fantasy illustration, Magic: The Gathering card art style, high detail --ar 5:7 --no text, watermark, signature, close-up, portrait crop, cropped head, muted colors, desaturated, washed out", "prompt 1. Painterly digital fantasy illustration, Magic: The Gathering card art style, high detail --ar 5:7 --no text, watermark, signature, close-up, portrait crop, cropped head, muted colors, desaturated, washed out");
	}

	@Test
	void anInstructionWithNothingToRefineJustGeneratesFresh() {
		Treatment treatment = service.generate(USER, DECK, CARD, 1, Mode.RESKIN, "make the armor darker", false, false);

		assertThat(treatment.current().instruction()).isEqualTo("make the armor darker");
		assertThat(llm.lastUser).doesNotContain("Previous result");
	}

	@Test
	void anOlderGenerationCanBeMadeCurrent() {
		Treatment first = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		Treatment back = service.setCurrent(USER, DECK, CARD, 1, first.current().id());

		assertThat(back.current().prompt()).isEqualTo("prompt 1. Painterly digital fantasy illustration, Magic: The Gathering card art style, high detail --ar 5:7 --no text, watermark, signature, close-up, portrait crop, cropped head, muted colors, desaturated, washed out");
	}

	@Test
	void anotherPlayersDeckLooksMissing() {
		assertThatThrownBy(() -> service.generate(STRANGER, DECK, CARD, 1, Mode.NICKNAME, null, false, false))
				.isInstanceOf(ApiException.class).hasMessageContaining("Deck not found");
		assertThatThrownBy(() -> service.saveLore(STRANGER, DECK, "x", null)).isInstanceOf(ApiException.class);
		assertThat(llm.calls).isZero();
	}

	@Test
	void anUnknownCardIsRefusedBeforeTheModelIsAsked() {
		assertThatThrownBy(() -> service.generate(USER, DECK, UUID.randomUUID(), 1, Mode.NICKNAME, null, false, false))
				.isInstanceOf(ApiException.class).hasMessageContaining("Card not found");
		assertThat(llm.calls).isZero();
	}

	@Test
	void aGenerationThatBelongsToNoneOfThisCardsIsRefused() {
		service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThatThrownBy(() -> service.setCurrent(USER, DECK, CARD, 1, UUID.randomUUID()))
				.isInstanceOf(ApiException.class).hasMessageContaining("Generation not found");
	}

	@Test
	void characterIsStoredWithTheGeneration() {
		Treatment treatment = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);

		assertThat(treatment.current().character()).isEqualTo(new Character("T", "w", "r", "o", "s"));
	}

	@Test
	void pickingAnOlderResultBringsItsModeBack() {
		Treatment a = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);
		service.generate(USER, DECK, CARD, 1, Mode.RESKIN, null, false, false);

		Treatment back = service.setCurrent(USER, DECK, CARD, 1, a.current().id());

		assertThat(back.mode()).isEqualTo(Mode.NICKNAME);
	}

	@Test
	void aStrangerCannotReadOrChangeAnything() {
		Treatment mine = service.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false);
		int callsBefore = llm.calls;

		assertThatThrownBy(() -> service.lore(STRANGER, DECK)).isInstanceOf(ApiException.class).hasMessageContaining("Deck not found");
		assertThatThrownBy(() -> service.treatments(STRANGER, DECK)).isInstanceOf(ApiException.class).hasMessageContaining("Deck not found");
		assertThatThrownBy(() -> service.history(STRANGER, DECK, CARD, 1)).isInstanceOf(ApiException.class).hasMessageContaining("Deck not found");
		assertThatThrownBy(() -> service.setCurrent(STRANGER, DECK, CARD, 1, mine.current().id()))
				.isInstanceOf(ApiException.class).hasMessageContaining("Deck not found");
		assertThat(llm.calls).isEqualTo(callsBefore);
	}

	@Test
	void aFailingModelLeavesNothingBehind() {
		var failing = new LlmClient() {
			@Override
			public String complete(String system, String user) {
				throw ApiException.unavailable("down");
			}

			@Override
			public String modelName() {
				return "fake";
			}
		};
		var svc = new ProxyService(repo, new OneCard(), new ProxyPromptService(failing), failing);

		assertThatThrownBy(() -> svc.generate(USER, DECK, CARD, 1, Mode.NICKNAME, null, false, false)).isInstanceOf(ApiException.class).hasMessageContaining("down");
		assertThat(repo.treatmentId).isNull();
		assertThat(repo.generations).isEmpty();
	}
}
