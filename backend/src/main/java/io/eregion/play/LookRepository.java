package io.eregion.play;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** Sleeves and playmats: each player's images, the choice on each deck, the player's defaults, and who may see them. */
@Repository
public class LookRepository {

	public record LookRow(UUID id, String kind, String label, int width, int height, Instant createdAt) {
	}

	/** storedIn is "database" (data holds the bytes) or "s3" (data is null; the bytes are in the bucket). */
	public record LookImage(UUID id, String contentType, byte[] data, String storedIn) {
	}

	/** A sleeve and a playmat id, either of which may be null. */
	public record Pair(UUID sleeveId, UUID playmatId) {
	}

	private final JdbcClient jdbc;

	public LookRepository(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	/** inDatabase false leaves data empty and marks the row as stored in the bucket; the caller puts the bytes there. */
	public UUID insert(UUID userId, String kind, String label, String contentType, byte[] data, int width, int height, boolean inDatabase) {
		return jdbc.sql("""
				INSERT INTO play_looks (user_id, kind, label, content_type, data, size_bytes, stored_in, width, height)
				VALUES (:user, :kind, :label, :type, :data, :size, :storedIn, :width, :height) RETURNING id
				""")
				.param("user", userId)
				.param("kind", kind)
				.param("label", label)
				.param("type", contentType)
				.param("data", inDatabase ? data : null)
				.param("size", data.length)
				.param("storedIn", inDatabase ? "database" : "s3")
				.param("width", width)
				.param("height", height)
				.query(UUID.class)
				.single();
	}

	public int count(UUID userId) {
		return jdbc.sql("SELECT COUNT(*) FROM play_looks WHERE user_id = :user").param("user", userId).query(Integer.class).single();
	}

	public List<LookRow> list(UUID userId) {
		return jdbc.sql("SELECT id, kind, label, width, height, created_at FROM play_looks WHERE user_id = :user ORDER BY created_at, id")
				.param("user", userId).query(LookRepository::map).list();
	}

	/** Only returns the image when it belongs to the user, so a stranger's id looks like a missing one. */
	public Optional<LookRow> findOwned(UUID id, UUID userId) {
		return jdbc.sql("SELECT id, kind, label, width, height, created_at FROM play_looks WHERE id = :id AND user_id = :user")
				.param("id", id).param("user", userId).query(LookRepository::map).optional();
	}

	/** Decks and defaults that chose it fall back by the foreign keys (ON DELETE SET NULL). */
	public void delete(UUID id) {
		jdbc.sql("DELETE FROM play_looks WHERE id = :id").param("id", id).update();
	}

	public Pair defaults(UUID userId) {
		return jdbc.sql("SELECT sleeve_id, playmat_id FROM play_look_defaults WHERE user_id = :user").param("user", userId)
				.query(LookRepository::pair).optional().orElse(new Pair(null, null));
	}

	public void setDefaults(UUID userId, Pair defaults) {
		jdbc.sql("""
				INSERT INTO play_look_defaults (user_id, sleeve_id, playmat_id) VALUES (:user, :sleeve, :playmat)
				ON CONFLICT (user_id) DO UPDATE SET sleeve_id = EXCLUDED.sleeve_id, playmat_id = EXCLUDED.playmat_id
				""").param("user", userId).param("sleeve", defaults.sleeveId()).param("playmat", defaults.playmatId()).update();
	}

	/** What a deck chose; the caller has checked the deck is the player's own. */
	public Pair deckLook(UUID deckId) {
		return jdbc.sql("SELECT sleeve_id, playmat_id FROM decks WHERE id = :deck").param("deck", deckId).query(LookRepository::pair).single();
	}

	/** Not a deck edit: no new version, and the deck's updated time stays. */
	public void setDeckLook(UUID deckId, Pair look) {
		jdbc.sql("UPDATE decks SET sleeve_id = :sleeve, playmat_id = :playmat WHERE id = :deck")
				.param("deck", deckId).param("sleeve", look.sleeveId()).param("playmat", look.playmatId()).update();
	}

	/**
	 * What each seat of a lobby shows, by seat number: the seated deck's choice, else the player's default, else none.
	 * Read live, so a change (or a deleted image) shows at once, before and after the start.
	 */
	public Map<Integer, Pair> seatLooks(UUID lobbyId) {
		return jdbc.sql("""
				SELECT s.seat, COALESCE(d.sleeve_id, def.sleeve_id) AS sleeve_id, COALESCE(d.playmat_id, def.playmat_id) AS playmat_id
				  FROM play_seats s
				  LEFT JOIN decks d ON d.id = s.deck_id
				  LEFT JOIN play_look_defaults def ON def.user_id = s.user_id
				 WHERE s.lobby_id = :lobby
				""").param("lobby", lobbyId)
				.query((rs, n) -> Map.entry(rs.getInt("seat"), pair(rs, n))).list().stream()
				.collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
	}

	/**
	 * The image, when the viewer owns it, or sits at a play table (open or playing, not closed) with its owner, where it
	 * is what the owner's seat shows: the sleeve or playmat of the deck they brought, or their default when that deck
	 * chose none (or no deck is chosen yet). Anything else looks like a missing image.
	 */
	public Optional<LookImage> imageFor(UUID id, UUID viewerId) {
		return jdbc.sql("""
				SELECT lk.id, lk.content_type, lk.data, lk.stored_in FROM play_looks lk
				 WHERE lk.id = :id
				   AND (lk.user_id = :viewer OR EXISTS (
				        SELECT 1 FROM play_seats viewer_seat
				          JOIN play_lobbies l ON l.id = viewer_seat.lobby_id AND l.status IN ('open', 'started')
				          JOIN play_seats owner_seat ON owner_seat.lobby_id = l.id AND owner_seat.user_id = lk.user_id
				          LEFT JOIN decks d ON d.id = owner_seat.deck_id
				          LEFT JOIN play_look_defaults def ON def.user_id = owner_seat.user_id
				         WHERE viewer_seat.user_id = :viewer
				           AND lk.id = CASE lk.kind WHEN 'sleeve' THEN COALESCE(d.sleeve_id, def.sleeve_id)
				                                    WHEN 'playmat' THEN COALESCE(d.playmat_id, def.playmat_id) END))
				""")
				.param("id", id)
				.param("viewer", viewerId)
				.query((rs, n) -> new LookImage(rs.getObject("id", UUID.class), rs.getString("content_type"), rs.getBytes("data"), rs.getString("stored_in")))
				.optional();
	}

	/**
	 * The player's seat now shows something else: every open or playing lobby they sit at gets a new version, so the
	 * others' next poll picks it up.
	 */
	public void touchLobbiesOf(UUID userId) {
		jdbc.sql("""
				UPDATE play_lobbies SET version = version + 1, updated_at = now()
				 WHERE status IN ('open', 'started') AND id IN (SELECT lobby_id FROM play_seats WHERE user_id = :user)
				""").param("user", userId).update();
	}

	private static LookRow map(ResultSet rs, int n) throws SQLException {
		return new LookRow(rs.getObject("id", UUID.class), rs.getString("kind"), rs.getString("label"), rs.getInt("width"), rs.getInt("height"),
				rs.getTimestamp("created_at").toInstant());
	}

	private static Pair pair(ResultSet rs, int n) throws SQLException {
		return new Pair(rs.getObject("sleeve_id", UUID.class), rs.getObject("playmat_id", UUID.class));
	}
}
