package io.eregion.proxy;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import io.eregion.proxy.ProxyDtos.CardNote;
import io.eregion.proxy.ProxyDtos.Character;
import io.eregion.proxy.ProxyDtos.Design;
import io.eregion.proxy.ProxyDtos.Draft;
import io.eregion.proxy.ProxyDtos.Generation;
import io.eregion.proxy.ProxyDtos.Lesson;
import io.eregion.proxy.ProxyDtos.LibraryCharacter;
import io.eregion.proxy.ProxyDtos.Lore;
import io.eregion.proxy.ProxyDtos.Mode;
import io.eregion.proxy.ProxyDtos.Parts;
import io.eregion.proxy.ProxyDtos.Pick;
import io.eregion.proxy.ProxyDtos.Treatment;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class ProxyRepository {

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private static final String GENERATION_COLUMNS = "g.id AS g_id, g.created_at AS g_created, g.instruction AS g_instruction, "
			+ "g.nickname AS g_nickname, g.character_json AS g_character, g.prompt AS g_prompt, g.model AS g_model, g.parts_json AS g_parts";

	private final JdbcClient jdbc;

	public ProxyRepository(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public boolean ownsDeck(UUID deckId, UUID userId) {
		return jdbc.sql("SELECT EXISTS (SELECT 1 FROM decks WHERE id = :deck AND owner_id = :user AND deleted_at IS NULL)")
				.param("deck", deckId).param("user", userId).query(Boolean.class).single();
	}

	public Lore lore(UUID deckId) {
		return jdbc.sql("SELECT lore, mj_params FROM decks WHERE id = :deck")
				.param("deck", deckId)
				.query((rs, n) -> new Lore(rs.getString("lore"), rs.getString("mj_params")))
				.single();
	}

	public void saveLore(UUID deckId, String lore, String mjParams) {
		jdbc.sql("UPDATE decks SET lore = :lore, mj_params = :params WHERE id = :deck")
				.param("lore", blankToNull(lore)).param("params", blankToNull(mjParams)).param("deck", deckId).update();
	}

	/** Only the Midjourney parameters, so the Proxies section never overwrites the digest the Lore section writes. */
	public void saveMjParams(UUID deckId, String mjParams) {
		jdbc.sql("UPDATE decks SET mj_params = :params WHERE id = :deck")
				.param("params", blankToNull(mjParams)).param("deck", deckId).update();
	}

	/** Every treatment of the deck with its current generation. */
	public List<Treatment> treatments(UUID deckId) {
		return jdbc.sql("""
				SELECT t.id, t.card_id, t.copy, t.mode, t.current_generation_id, t.confirmed_at, %s
				  FROM proxy_treatments t
				  LEFT JOIN proxy_generations g ON g.id = t.current_generation_id
				 WHERE t.deck_id = :deck
				 ORDER BY t.created_at
				""".formatted(GENERATION_COLUMNS))
				.param("deck", deckId)
				.query(ProxyRepository::treatment)
				.list();
	}

	/** The thread of one entry of a card in the deck. */
	public Optional<Treatment> treatment(UUID deckId, UUID cardId, int copy) {
		return jdbc.sql("""
				SELECT t.id, t.card_id, t.copy, t.mode, t.current_generation_id, t.confirmed_at, %s
				  FROM proxy_treatments t
				  LEFT JOIN proxy_generations g ON g.id = t.current_generation_id
				 WHERE t.deck_id = :deck AND t.card_id = :card AND t.copy = :copy
				""".formatted(GENERATION_COLUMNS))
				.param("deck", deckId).param("card", cardId).param("copy", copy)
				.query(ProxyRepository::treatment)
				.optional();
	}

	/** Stores a finished generation and makes it current, all or nothing. Returns the generation id. */
	@Transactional
	public UUID record(UUID deckId, UUID cardId, int copy, Mode mode, String instruction, Draft draft, String model) {
		UUID treatmentId = upsertTreatment(deckId, cardId, copy, mode);
		UUID generationId = insertGeneration(treatmentId, instruction, draft, model);
		setCurrent(treatmentId, generationId);
		return generationId;
	}

	/** Creates the treatment for an entry of a card, or switches its mode. Returns its id. */
	public UUID upsertTreatment(UUID deckId, UUID cardId, int copy, Mode mode) {
		return jdbc.sql("""
				INSERT INTO proxy_treatments (deck_id, card_id, copy, mode) VALUES (:deck, :card, :copy, :mode)
				ON CONFLICT (deck_id, card_id, copy) DO UPDATE SET mode = EXCLUDED.mode, updated_at = now()
				RETURNING id
				""")
				.param("deck", deckId).param("card", cardId).param("copy", copy).param("mode", mode.name())
				.query(UUID.class).single();
	}

	public UUID insertGeneration(UUID treatmentId, String instruction, Draft draft, String model) {
		return jdbc.sql("""
				INSERT INTO proxy_generations (treatment_id, instruction, nickname, character_json, prompt, model, parts_json)
				VALUES (:treatment, :instruction, :nickname, :character, :prompt, :model, :parts) RETURNING id
				""")
				.param("treatment", treatmentId)
				.param("instruction", blankToNull(instruction))
				.param("nickname", draft.nickname())
				.param("character", JSON.writeValueAsString(draft.character()))
				.param("prompt", draft.prompt())
				.param("model", model)
				.param("parts", draft.parts() == null ? null : JSON.writeValueAsString(draft.parts()))
				.query(UUID.class).single();
	}

	/** A new current generation is not yet approved, so this also clears the confirmation. */
	public void setCurrent(UUID treatmentId, UUID generationId) {
		jdbc.sql("UPDATE proxy_treatments SET current_generation_id = :gen, confirmed_at = NULL, updated_at = now() WHERE id = :id")
				.param("gen", generationId).param("id", treatmentId).update();
	}

	/** Approves (or un-approves) the treatment's current generation as the card's design. */
	public void confirm(UUID treatmentId, boolean confirmed) {
		jdbc.sql("UPDATE proxy_treatments SET confirmed_at = CASE WHEN :confirmed THEN now() ELSE NULL END, updated_at = now() WHERE id = :id")
				.param("confirmed", confirmed).param("id", treatmentId).update();
	}

	/** The deck's standing rules for its art, or null. */
	public String artRules(UUID deckId) {
		return jdbc.sql("SELECT art_rules FROM decks WHERE id = :deck").param("deck", deckId).query(String.class).optional().orElse(null);
	}

	public void saveArtRules(UUID deckId, String rules) {
		jdbc.sql("UPDATE decks SET art_rules = :rules WHERE id = :deck").param("rules", blankToNull(rules)).param("deck", deckId).update();
	}

	/** The deck's lessons, oldest first. */
	public List<Lesson> lessons(UUID deckId) {
		return jdbc.sql("SELECT id, lesson, created_at FROM proxy_lessons WHERE deck_id = :deck ORDER BY created_at")
				.param("deck", deckId)
				.query((rs, n) -> new Lesson(rs.getObject("id", UUID.class), rs.getString("lesson"), rs.getTimestamp("created_at").toInstant()))
				.list();
	}

	public void addLesson(UUID deckId, String lesson) {
		jdbc.sql("INSERT INTO proxy_lessons (deck_id, lesson) VALUES (:deck, :lesson)").param("deck", deckId).param("lesson", lesson.strip()).update();
	}

	/** False when no such lesson belongs to the deck. */
	public boolean deleteLesson(UUID deckId, UUID lessonId) {
		return jdbc.sql("DELETE FROM proxy_lessons WHERE id = :id AND deck_id = :deck").param("id", lessonId).param("deck", deckId).update() > 0;
	}

	/** Adds one entry to the thread of an entry of a card. */
	public void addNote(UUID deckId, UUID cardId, int copy, String kind, String note, String prompt) {
		jdbc.sql("INSERT INTO proxy_card_notes (deck_id, card_id, copy, kind, note, prompt) VALUES (:deck, :card, :copy, :kind, :note, :prompt)")
				.param("deck", deckId).param("card", cardId).param("copy", copy).param("kind", kind).param("note", note.strip()).param("prompt", prompt).update();
	}

	/** The thread of an entry of a card, oldest first, its last {@code limit} entries. */
	public List<CardNote> notes(UUID deckId, UUID cardId, int copy, int limit) {
		return jdbc.sql("""
				SELECT kind, note, prompt, created_at FROM (
				  SELECT kind, note, prompt, created_at FROM proxy_card_notes
				   WHERE deck_id = :deck AND card_id = :card AND copy = :copy ORDER BY created_at DESC LIMIT :limit) recent
				 ORDER BY created_at
				""")
				.param("deck", deckId).param("card", cardId).param("copy", copy).param("limit", limit)
				.query((rs, n) -> new CardNote(rs.getString("kind"), rs.getString("note"), rs.getString("prompt"), rs.getTimestamp("created_at").toInstant()))
				.list();
	}

	/** Rejection reasons given at least {@code minCount} times across the deck's cards, most frequent first. */
	public List<String> recurringReasons(UUID deckId, int minCount) {
		return jdbc.sql("""
				SELECT min(note) AS note FROM proxy_card_notes WHERE deck_id = :deck AND kind = 'REJECT'
				 GROUP BY lower(note) HAVING count(*) >= :min ORDER BY count(*) DESC, min(note)
				""")
				.param("deck", deckId).param("min", minCount).query(String.class).list();
	}

	/** The deck's character library, by name. */
	public List<LibraryCharacter> characters(UUID deckId) {
		return jdbc.sql("SELECT id, name, race, design FROM proxy_characters WHERE deck_id = :deck ORDER BY lower(name)")
				.param("deck", deckId)
				.query((rs, n) -> new LibraryCharacter(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("race"), rs.getString("design")))
				.list();
	}

	/** Saves a character's locked design; saving the same name again (in any case) replaces it. */
	public void saveCharacter(UUID deckId, String name, String race, String design) {
		jdbc.sql("""
				INSERT INTO proxy_characters (deck_id, name, race, design) VALUES (:deck, :name, :race, :design)
				ON CONFLICT (deck_id, lower(name)) DO UPDATE SET name = EXCLUDED.name, race = EXCLUDED.race, design = EXCLUDED.design, updated_at = now()
				""")
				.param("deck", deckId).param("name", name.strip()).param("race", blankToNull(race)).param("design", design.strip()).update();
	}

	/** False when no such character belongs to the deck. */
	public boolean deleteCharacter(UUID deckId, UUID characterId) {
		return jdbc.sql("DELETE FROM proxy_characters WHERE id = :id AND deck_id = :deck").param("id", characterId).param("deck", deckId).update() > 0;
	}

	/**
	 * Designs the player approved on the deck's other cards, newest first, at most {@code limit}. The card's other entries
	 * count as other cards, so a second Nazgul knows what the first one looks like.
	 */
	public List<Design> designs(UUID deckId, UUID exceptCardId, int exceptCopy, int limit) {
		return jdbc.sql("""
				SELECT c.name, g.nickname, g.character_json, g.prompt
				  FROM proxy_treatments t
				  JOIN cards c ON c.id = t.card_id
				  JOIN proxy_generations g ON g.id = t.current_generation_id
				 WHERE t.deck_id = :deck AND NOT (t.card_id = :card AND t.copy = :copy) AND t.confirmed_at IS NOT NULL
				 ORDER BY t.confirmed_at DESC
				 LIMIT :limit
				""")
				.param("deck", deckId).param("card", exceptCardId).param("copy", exceptCopy).param("limit", limit)
				.query((rs, n) -> new Design(rs.getString("name"), rs.getString("nickname"), readCharacter(rs.getString("character_json")).who(),
						rs.getString("prompt")))
				.list();
	}

	/** True when the generation belongs to that treatment, so one player cannot point at another's rows. */
	public boolean generationBelongs(UUID treatmentId, UUID generationId) {
		return jdbc.sql("SELECT EXISTS (SELECT 1 FROM proxy_generations WHERE id = :gen AND treatment_id = :treatment)")
				.param("gen", generationId).param("treatment", treatmentId).query(Boolean.class).single();
	}

	public List<Generation> history(UUID treatmentId) {
		return jdbc.sql("SELECT " + GENERATION_COLUMNS + " FROM proxy_generations g WHERE g.treatment_id = :treatment ORDER BY g.created_at DESC")
				.param("treatment", treatmentId)
				.query((rs, n) -> generation(rs))
				.list();
	}

	/** What the deck's other cards (and the card's other entries) already have, for the model's context. */
	public List<Pick> picks(UUID deckId, UUID exceptCardId, int exceptCopy) {
		return jdbc.sql("""
				SELECT c.name, g.nickname, g.character_json, g.prompt, g.parts_json
				  FROM proxy_treatments t
				  JOIN cards c ON c.id = t.card_id
				  JOIN proxy_generations g ON g.id = t.current_generation_id
				 WHERE t.deck_id = :deck AND NOT (t.card_id = :card AND t.copy = :copy)
				 ORDER BY t.created_at
				""")
				.param("deck", deckId).param("card", exceptCardId).param("copy", exceptCopy)
				.query((rs, n) -> {
					Character character = readCharacter(rs.getString("character_json"));
					String parts = rs.getString("parts_json");
					String palette = parts == null ? "" : nullToBlank(JSON.readValue(parts, Parts.class).palette());
					if (palette.isBlank()) {
						palette = ColourKeys.paletteClause(rs.getString("prompt"));
					}
					return new Pick(rs.getString("name"), rs.getString("nickname"), character.tier(), character.signature(), palette);
				})
				.list();
	}

	private static Treatment treatment(ResultSet rs, int n) throws SQLException {
		UUID current = rs.getObject("current_generation_id", UUID.class);
		return new Treatment(rs.getObject("id", UUID.class), rs.getObject("card_id", UUID.class), Mode.valueOf(rs.getString("mode")), current,
				current == null ? null : generation(rs), rs.getTimestamp("confirmed_at") != null, rs.getInt("copy"));
	}

	private static Generation generation(ResultSet rs) throws SQLException {
		String parts = rs.getString("g_parts");
		return new Generation(rs.getObject("g_id", UUID.class), rs.getTimestamp("g_created").toInstant(), rs.getString("g_instruction"),
				rs.getString("g_nickname"), readCharacter(rs.getString("g_character")), rs.getString("g_prompt"), rs.getString("g_model"),
				parts == null ? null : JSON.readValue(parts, Parts.class));
	}

	private static Character readCharacter(String json) {
		return JSON.readValue(json, Character.class);
	}

	private static String nullToBlank(String value) {
		return value == null ? "" : value.strip();
	}

	private static String blankToNull(String value) {
		return value == null || value.isBlank() ? null : value.strip();
	}
}
