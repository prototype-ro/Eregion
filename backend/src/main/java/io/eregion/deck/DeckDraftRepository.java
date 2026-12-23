package io.eregion.deck;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import io.eregion.deck.DeckDtos.DeckCardInput;
import tools.jackson.databind.json.JsonMapper;

/** The unsaved edits autosave keeps, one draft per player and deck. */
@Repository
public class DeckDraftRepository {

	/** A stored draft without its cards, which DeckRepository.draftLines reads. */
	public record DraftRow(Integer baseVersion, Instant updatedAt) {
	}

	private static final JsonMapper JSON = JsonMapper.builder().build();

	private final JdbcClient jdbc;

	public DeckDraftRepository(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public Optional<DraftRow> find(UUID deckId, UUID userId) {
		return jdbc.sql("SELECT base_version, updated_at FROM deck_drafts WHERE deck_id = :d AND user_id = :u")
				.param("d", deckId).param("u", userId)
				.query((rs, n) -> new DraftRow((Integer) rs.getObject("base_version"), rs.getTimestamp("updated_at").toInstant()))
				.optional();
	}

	public void save(UUID deckId, UUID userId, Integer baseVersion, List<DeckCardInput> lines) {
		jdbc.sql("""
				INSERT INTO deck_drafts (deck_id, user_id, base_version, lines) VALUES (:d, :u, CAST(:base AS int), CAST(:lines AS jsonb))
				ON CONFLICT (deck_id, user_id) DO UPDATE
				   SET base_version = EXCLUDED.base_version, lines = EXCLUDED.lines, updated_at = now()
				""").param("d", deckId).param("u", userId).param("base", baseVersion).param("lines", JSON.writeValueAsString(lines)).update();
	}

	public void clear(UUID deckId, UUID userId) {
		jdbc.sql("DELETE FROM deck_drafts WHERE deck_id = :d AND user_id = :u").param("d", deckId).param("u", userId).update();
	}
}
