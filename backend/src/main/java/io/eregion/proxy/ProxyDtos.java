package io.eregion.proxy;

import java.time.Instant;
import java.util.UUID;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public final class ProxyDtos {

	private ProxyDtos() {
	}

	/** NICKNAME invents a new name and character. RESKIN keeps the card's own name and gives it a new character and art. */
	public enum Mode {
		NICKNAME, RESKIN
	}

	/** Who the card is in the deck's lore. {@code tier} is free text taken from the lore, such as "Aelathir" or "Lathaar-tier". */
	public record Character(String tier, String who, String race, String role, String signature) {
	}

	/**
	 * The prompt's sentence part split into its parts, in prompt order, so one part can be edited or rewritten alone. The style
	 * line and the parameters are not parts: they stay as they are.
	 */
	public record Parts(String design, String pose, String setting, String light, String palette, String camera) {

		public static final List<String> NAMES = List.of("design", "pose", "setting", "light", "palette", "camera");

		public String get(String name) {
			return switch (name) {
				case "design" -> design;
				case "pose" -> pose;
				case "setting" -> setting;
				case "light" -> light;
				case "palette" -> palette;
				case "camera" -> camera;
				default -> throw new IllegalArgumentException(name);
			};
		}

		public Parts with(String name, String text) {
			return new Parts("design".equals(name) ? text : design, "pose".equals(name) ? text : pose, "setting".equals(name) ? text : setting,
					"light".equals(name) ? text : light, "palette".equals(name) ? text : palette, "camera".equals(name) ? text : camera);
		}
	}

	/** What the model answers for one card. {@code nickname} is null in RESKIN mode; {@code parts} is null when the answer had none. */
	public record Draft(String nickname, Character character, String prompt, Parts parts) {

		public Draft(String nickname, Character character, String prompt) {
			this(nickname, character, prompt, null);
		}
	}

	public record Generation(UUID id, Instant createdAt, String instruction, String nickname, Character character, String prompt, String model,
			Parts parts) {

		public Generation(UUID id, Instant createdAt, String instruction, String nickname, Character character, String prompt, String model) {
			this(id, createdAt, instruction, nickname, character, prompt, model, null);
		}
	}

	/** One entry of a card's thread: what the player asked, picked, turned down (and why) or learned from a render. */
	public record CardNote(String kind, String note, String prompt, Instant createdAt) {
	}

	/** A locked design for one character, reused on any card of the deck that shows them. */
	public record LibraryCharacter(UUID id, String name, String race, String design) {
	}

	/**
	 * What the player wants this generation to show, beyond the card itself. Every field may be null or empty. {@code palette} is up
	 * to three named colours and {@code background} the colour of the field that fills most of the frame.
	 */
	public record Direction(String premise, String character, String race, String concept, List<String> palette, String background) {

		public static final Direction NONE = new Direction(null, null, null, null);

		public Direction(String premise, String character, String race, String concept) {
			this(premise, character, race, concept, List.of(), null);
		}

		public Direction {
			palette = palette == null ? List.of() : palette.stream().filter(c -> c != null && !c.isBlank()).map(String::strip).limit(3).toList();
		}

		public static Direction premise(String premise) {
			return new Direction(premise, null, null, null);
		}

		public Direction withConcept(String picked) {
			return new Direction(premise, character, race, picked, palette, background);
		}
	}

	/** Three ways to stage the card, from the concept pass, for the player to pick from before a prompt is written. */
	public record Pitches(String moment, String subject, List<String> pitches) {
	}

	public record RenderReply(Treatment treatment, List<String> diagnosis, String lesson) {
	}

	/** {@code confirmed}: the player approved the current generation as this card's design; cleared when the current one changes. */
	/** copy is which entry of the card in the deck the thread belongs to: 1, or 2 and up for its further entries. */
	public record Treatment(UUID id, UUID cardId, Mode mode, UUID currentGenerationId, Generation current, boolean confirmed, int copy) {

		public Treatment(UUID id, UUID cardId, Mode mode, UUID currentGenerationId, Generation current, boolean confirmed) {
			this(id, cardId, mode, currentGenerationId, current, confirmed, 1);
		}

		public Treatment(UUID id, UUID cardId, Mode mode, UUID currentGenerationId, Generation current) {
			this(id, cardId, mode, currentGenerationId, current, false, 1);
		}
	}

	/** A design the player approved on another card of the deck: reused word for word when that subject appears again. */
	public record Design(String cardName, String nickname, String who, String prompt) {
	}

	/** One lesson from an earlier render: what went wrong and the fix that worked. */
	public record Lesson(UUID id, String lesson, Instant createdAt) {
	}

	/**
	 * What the player has settled for the deck's art: standing rules, lessons, the character library, and the rejection reasons
	 * that keep coming back across cards (offered as lessons).
	 */
	public record ArtMemory(String rules, List<Lesson> lessons, List<LibraryCharacter> characters, List<String> recurringReasons) {
	}

	/** Everything the deck remembers that a generation must respect, plus this card's own thread. */
	public record DeckMemory(String rules, List<String> lessons, List<Design> designs, List<LibraryCharacter> characters, List<CardNote> thread) {

		public static final DeckMemory EMPTY = new DeckMemory(null, List.of(), List.of(), List.of(), List.of());

		public DeckMemory(String rules, List<String> lessons, List<Design> designs) {
			this(rules, lessons, designs, List.of(), List.of());
		}

		public boolean isEmpty() {
			return (rules == null || rules.isBlank()) && lessons.isEmpty() && designs.isEmpty() && characters.isEmpty() && thread.isEmpty();
		}
	}

	public record RulesRequest(@Size(max = 12000) String rules) {
	}

	public record PitchRequest(@NotNull Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, boolean ignoreLore,
			@Size(max = 80) String tier, @Size(max = 1000) String premise, @Size(max = 400) String character, @Size(max = 60) String race,
			@Size(max = 3) List<@Size(max = 40) String> palette, @Size(max = 40) String background) {

		public Direction direction() {
			return new Direction(premise, character, race, null, palette, background);
		}
	}

	public record EditRequest(@NotNull Parts parts) {
	}

	public record RewriteRequest(@NotBlank @Pattern(regexp = "design|pose|setting|light|palette|camera") String part,
			@NotBlank @Size(max = 1000) String instruction) {
	}

	/** A rendered image, base64, at most about 10 MB. */
	public record RenderRequest(@NotBlank @Pattern(regexp = "image/(png|jpeg|webp|gif)") String mediaType, @NotBlank @Size(max = 14_000_000) String data) {
	}

	public record LibraryRequest(@NotBlank @Size(max = 120) String name, @Size(max = 60) String race, @NotBlank @Size(max = 4000) String design) {
	}

	public record LessonRequest(@NotBlank @Size(max = 400) String lesson) {
	}

	public record ConfirmRequest(boolean confirmed) {
	}

	/**
	 * What the model already knows about the other cards of the deck, so names do not clash and — via {@code signature} —
	 * so a new card's visual concept can actually be checked against what other cards already settled on, not just their names.
	 * {@code palette} is its palette clause, so a new card can be given a colour key the deck does not already use.
	 */
	public record Pick(String cardName, String nickname, String tier, String signature, String palette) {
		public Pick(String cardName, String nickname, String tier, String signature) {
			this(cardName, nickname, tier, signature, null);
		}
	}

	/** The card facts the model needs, copied out of the catalog. */
	public record CardFacts(String name, String manaCost, String typeLine, String colors, String oracleText) {
	}

	/**
	 * {@code ignoreType} lets a card's art break from its printed type/subtype when the lore says this subject is something else.
	 * {@code ignoreRulesText} drops the card's own rules text as an anchor, so the subject comes from the lore and the type alone.
	 * {@code loreOnly} sends the model nothing of the card but its type — creature type for a creature, card type for anything else: no name, cost,
	 * colours, rules text or other types.
	 * {@code ignoreLore} is the opposite extreme: the deck's lore is not sent at all, so the card stands alone with no deck character or place names. Mutually exclusive with {@code loreOnly}; if both are set, {@code loreOnly} wins.
	 * {@code tier} is the lore group the player wants the card placed in (null or blank lets the model choose), ignored when {@code ignoreLore} is set.
	 */
	/**
	 * {@code premise}, {@code character} and {@code race} say what the card should show; {@code concept} is a pitch the player picked
	 * (and maybe edited), which replaces the concept pass; {@code reason} says why the current result was turned down.
	 */
	public record GenerateRequest(@NotNull Mode mode, @Size(max = 4000) String instruction, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			@Size(max = 80) String tier, boolean ignoreLore, @Size(max = 1000) String premise, @Size(max = 400) String character,
			@Size(max = 60) String race, @Size(max = 3000) String concept, @Size(max = 600) String reason,
			@Size(max = 3) List<@Size(max = 40) String> palette, @Size(max = 40) String background) {

		public GenerateRequest(Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, String tier, boolean ignoreLore,
				String premise) {
			this(mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, ignoreLore, premise, null, null, null, null, null, null);
		}

		public GenerateRequest(Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, String tier, boolean ignoreLore) {
			this(mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, ignoreLore, null);
		}

		public Direction direction() {
			return new Direction(premise, character, race, concept, palette, background);
		}

		public GenerateRequest(Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, String tier) {
			this(mode, instruction, ignoreType, ignoreRulesText, loreOnly, tier, false);
		}

		public GenerateRequest(Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly) {
			this(mode, instruction, ignoreType, ignoreRulesText, loreOnly, null, false);
		}

		public GenerateRequest(Mode mode, String instruction, boolean ignoreType, boolean ignoreRulesText) {
			this(mode, instruction, ignoreType, ignoreRulesText, false, null, false);
		}
	}

	public record CurrentRequest(@NotNull UUID generationId) {
	}

	public record LoreRequest(@Size(max = 60000) String lore, @Size(max = 200) String mjParams) {
	}

	public record MjParamsRequest(@Size(max = 200) String mjParams) {
	}

	public record Lore(String lore, String mjParams) {
	}

	/** One message of the advanced chat, before anything is committed. {@code role} is "user" or "assistant". */
	public record ChatTurn(@NotNull @Pattern(regexp = "user|assistant") String role, @NotBlank @Size(max = 8000) String content) {
	}

	public record ChatRequest(@NotNull Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly,
			@NotNull @Size(min = 1, max = 40) List<@Valid ChatTurn> messages, boolean ignoreLore) {

		public ChatRequest(Mode mode, boolean ignoreType, boolean ignoreRulesText, boolean loreOnly, List<ChatTurn> messages) {
			this(mode, ignoreType, ignoreRulesText, loreOnly, messages, false);
		}

		public ChatRequest(Mode mode, boolean ignoreType, boolean ignoreRulesText, List<ChatTurn> messages) {
			this(mode, ignoreType, ignoreRulesText, false, messages, false);
		}
	}

	public record ChatReply(String reply) {
	}
}
