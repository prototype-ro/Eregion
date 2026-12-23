package io.eregion.play;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class LobbyRepository {

	/** winners and finishedAt are set once the play bridge reported how the game ended. */
	public record LobbyRow(UUID id, String code, String name, String format, int maxSeats, String status, UUID hostId, int version,
			String gameEngine, String gameRoom, Instant createdAt, Instant startedAt, List<Integer> winners, Instant finishedAt,
			String ruleLevel) {
	}

	/** deckVersionId is set once the game starts: the version the seat plays with. */
	public record SeatRow(int seat, UUID userId, String displayName, UUID deckId, String deckName, boolean ready, UUID deckVersionId) {

		LobbyRules.Seat rules() {
			return new LobbyRules.Seat(seat, userId, displayName, deckId, ready);
		}
	}

	public record CommanderRow(int seat, String name, String imageArtCrop) {
	}

	/** One entry of a seat's deck. printed* are the real printing's pictures; customPrintingId is set when the entry shows the player's own art. */
	public record ExportRow(int seat, String name, String setCode, String collectorNumber, int quantity, String board,
			String printedNormal, String printedArtCrop, boolean hasBackFace, UUID customPrintingId) {
	}

	private static final String LOBBY = """
			SELECT id, code, name, format, max_seats, status, host_id, version, game_engine, game_room, created_at, started_at,
			       winner_seats, finished_at, rule_level
			  FROM play_lobbies
			""";

	/** The version a seat's deck is played with: fixed at the start, the deck's latest until then. */
	private static final String SEAT_VERSION = """
			COALESCE(s.deck_version_id,
			         (SELECT v.id FROM deck_versions v WHERE v.deck_id = s.deck_id ORDER BY v.version_number DESC LIMIT 1))
			""";

	private final JdbcClient jdbc;

	public LobbyRepository(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	// ---- lobbies ----

	/** Empty when the code is taken already, so the caller can draw another. */
	/** As below, at the column's default rule level (strict). */
	public Optional<UUID> insert(String code, String name, String format, int maxSeats, UUID hostId) {
		return insert(code, name, format, maxSeats, hostId, LobbyRules.STRICT);
	}

	public Optional<UUID> insert(String code, String name, String format, int maxSeats, UUID hostId, String ruleLevel) {
		return jdbc.sql("""
				INSERT INTO play_lobbies (code, name, format, max_seats, host_id, rule_level)
				VALUES (:code, :name, :format, :seats, :host, :level)
				ON CONFLICT (code) DO NOTHING RETURNING id
				""")
				.param("code", code)
				.param("name", name)
				.param("format", format)
				.param("seats", maxSeats)
				.param("host", hostId)
				.param("level", ruleLevel)
				.query(UUID.class)
				.optional();
	}

	public void setRuleLevel(UUID lobbyId, String ruleLevel) {
		jdbc.sql("UPDATE play_lobbies SET rule_level = :level WHERE id = :id").param("level", ruleLevel).param("id", lobbyId).update();
	}

	public Optional<LobbyRow> find(String code) {
		return jdbc.sql(LOBBY + " WHERE code = :code").param("code", code).query(LobbyRepository::mapLobby).optional();
	}

	/** The lobby, locked until the transaction ends, so two players cannot take the last seat at once. */
	public Optional<LobbyRow> lock(String code) {
		return jdbc.sql(LOBBY + " WHERE code = :code FOR UPDATE").param("code", code).query(LobbyRepository::mapLobby).optional();
	}

	/** The lobbies a player sits in that are still open or playing, the most recently changed first. */
	public List<LobbyRow> activeFor(UUID userId) {
		return jdbc.sql(LOBBY + """
				 WHERE status IN ('open', 'started') AND id IN (SELECT lobby_id FROM play_seats WHERE user_id = :user)
				 ORDER BY updated_at DESC
				""").param("user", userId).query(LobbyRepository::mapLobby).list();
	}

	public int activeCount(UUID userId) {
		return jdbc.sql("""
				SELECT COUNT(*) FROM play_seats s JOIN play_lobbies l ON l.id = s.lobby_id
				 WHERE s.user_id = :user AND l.status IN ('open', 'started')
				""").param("user", userId).query(Integer.class).single();
	}

	/** Marks a change, for the browsers that poll. */
	public void touch(UUID lobbyId) {
		jdbc.sql("UPDATE play_lobbies SET version = version + 1, updated_at = now() WHERE id = :id").param("id", lobbyId).update();
	}

	public void close(UUID lobbyId) {
		jdbc.sql("""
				UPDATE play_lobbies SET status = 'closed', closed_at = now(), version = version + 1, updated_at = now()
				 WHERE id = :id AND status <> 'closed'
				""").param("id", lobbyId).update();
	}

	/**
	 * Starts the game: each seat's deck is fixed at the version given for it (the one the start checked), so later edits
	 * do not reach this game, and the seats the game starts with are kept for its end.
	 */
	public void start(UUID lobbyId, String engine, String room, Map<Integer, UUID> versionBySeat) {
		versionBySeat.forEach((seat, version) -> jdbc.sql("UPDATE play_seats SET deck_version_id = :version WHERE lobby_id = :id AND seat = :seat")
				.param("id", lobbyId).param("seat", seat).param("version", version).update());
		jdbc.sql("""
				INSERT INTO play_game_seats (lobby_id, seat, user_id)
				SELECT lobby_id, seat, user_id FROM play_seats WHERE lobby_id = :id
				""").param("id", lobbyId).update();
		jdbc.sql("""
				UPDATE play_lobbies SET status = 'started', started_at = now(), game_engine = :engine, game_room = :room,
				       version = version + 1, updated_at = now()
				 WHERE id = :id
				""").param("id", lobbyId).param("engine", engine).param("room", room).update();
	}

	/** The game is over: the lobby closes and keeps the winning seats (none for a draw). */
	public void finish(UUID lobbyId, List<Integer> winners) {
		String seats = winners.stream().sorted().map(String::valueOf).collect(java.util.stream.Collectors.joining(",", "{", "}"));
		jdbc.sql("""
				UPDATE play_lobbies SET status = 'closed', closed_at = now(), finished_at = now(), winner_seats = CAST(:winners AS smallint[]),
				       version = version + 1, updated_at = now()
				 WHERE id = :id
				""").param("id", lobbyId).param("winners", seats).update();
	}

	/** Stamps when the game began; the first time is kept. Nothing a browser sees changes, so no version bump. */
	public void markBegun(UUID lobbyId) {
		jdbc.sql("UPDATE play_lobbies SET game_begun_at = now() WHERE id = :id AND game_begun_at IS NULL").param("id", lobbyId).update();
	}

	/** Null until the bridge said the game began. */
	public Instant gameBegunAt(UUID lobbyId) {
		return jdbc.sql("SELECT game_begun_at FROM play_lobbies WHERE id = :id").param("id", lobbyId)
				.query((rs, n) -> Optional.ofNullable(rs.getTimestamp("game_begun_at")).map(Timestamp::toInstant))
				.single().orElse(null);
	}

	/** Closes every lobby, open or playing, that has not changed since the cutoff. Returns how many closed. */
	public int closeIdle(Instant cutoff) {
		return jdbc.sql("""
				UPDATE play_lobbies SET status = 'closed', closed_at = now(), version = version + 1, updated_at = now()
				 WHERE status IN ('open', 'started') AND updated_at < :cutoff
				""").param("cutoff", Timestamp.from(cutoff)).update();
	}

	/** The seat numbers the game started with, including players who have left since. */
	public List<Integer> gameSeats(UUID lobbyId) {
		return jdbc.sql("SELECT seat FROM play_game_seats WHERE lobby_id = :lobby ORDER BY seat").param("lobby", lobbyId).query(Integer.class).list();
	}

	/** Until the transaction ends, one player's requests that could add a table to their count wait for each other. */
	public void lockPlayer(UUID userId) {
		io.eregion.common.AdvisoryLock.holdForTransaction(jdbc, "play-tables", userId);
	}

	// ---- seats ----

	public List<SeatRow> seats(UUID lobbyId) {
		return jdbc.sql("""
				SELECT s.seat, s.user_id, u.display_name, s.deck_id, d.name AS deck_name, s.ready, s.deck_version_id
				  FROM play_seats s JOIN users u ON u.id = s.user_id LEFT JOIN decks d ON d.id = s.deck_id
				 WHERE s.lobby_id = :lobby
				 ORDER BY s.seat
				""")
				.param("lobby", lobbyId)
				.query((rs, n) -> new SeatRow(rs.getInt("seat"), rs.getObject("user_id", UUID.class), rs.getString("display_name"),
						rs.getObject("deck_id", UUID.class), rs.getString("deck_name"), rs.getBoolean("ready"),
						rs.getObject("deck_version_id", UUID.class)))
				.list();
	}

	public void insertSeat(UUID lobbyId, int seat, UUID userId) {
		jdbc.sql("INSERT INTO play_seats (lobby_id, seat, user_id) VALUES (:lobby, :seat, :user)")
				.param("lobby", lobbyId).param("seat", seat).param("user", userId).update();
	}

	public boolean deleteSeat(UUID lobbyId, UUID userId) {
		return jdbc.sql("DELETE FROM play_seats WHERE lobby_id = :lobby AND user_id = :user")
				.param("lobby", lobbyId).param("user", userId).update() == 1;
	}

	public void updateSeat(UUID lobbyId, UUID userId, UUID deckId, boolean ready) {
		jdbc.sql("UPDATE play_seats SET deck_id = :deck, ready = :ready WHERE lobby_id = :lobby AND user_id = :user")
				.param("lobby", lobbyId).param("user", userId).param("deck", deckId).param("ready", ready).update();
	}

	public boolean kicked(UUID lobbyId, UUID userId) {
		return jdbc.sql("SELECT EXISTS (SELECT 1 FROM play_lobby_kicks WHERE lobby_id = :lobby AND user_id = :user)")
				.param("lobby", lobbyId).param("user", userId).query(Boolean.class).single();
	}

	public void kick(UUID lobbyId, UUID userId) {
		jdbc.sql("INSERT INTO play_lobby_kicks (lobby_id, user_id) VALUES (:lobby, :user) ON CONFLICT DO NOTHING")
				.param("lobby", lobbyId).param("user", userId).update();
	}

	public Optional<String> displayName(UUID userId) {
		return jdbc.sql("SELECT display_name FROM users WHERE id = :id").param("id", userId).query(String.class).optional();
	}

	// ---- decks ----

	/** The facts the lobby needs about one of the owner's decks, from its latest version. Empty when the deck is not theirs. */
	public Optional<LobbyRules.DeckFacts> deckFacts(UUID deckId, UUID ownerId) {
		if (deckId == null) {
			return Optional.empty();
		}
		return jdbc.sql("""
				SELECT d.deleted_at IS NOT NULL AS trashed, v.id AS version_id,
				       (SELECT COUNT(*) FROM deck_version_cards dc WHERE dc.version_id = v.id AND dc.board = 'commander') AS commanders,
				       COALESCE((SELECT SUM(dc.quantity) FROM deck_version_cards dc
				                  WHERE dc.version_id = v.id AND dc.board IN ('commander', 'main')), 0) AS cards
				  FROM decks d
				  LEFT JOIN LATERAL (SELECT x.id FROM deck_versions x WHERE x.deck_id = d.id ORDER BY x.version_number DESC LIMIT 1) v ON TRUE
				 WHERE d.id = :deck AND d.owner_id = :owner
				""")
				.param("deck", deckId)
				.param("owner", ownerId)
				.query((rs, n) -> new LobbyRules.DeckFacts(rs.getBoolean("trashed"), rs.getObject("version_id", UUID.class),
						rs.getInt("commanders"), rs.getInt("cards")))
				.optional();
	}

	/**
	 * The same facts for every seat of a lobby that holds a deck, by seat number, each from the deck's latest version. A
	 * seat whose deck is no longer its player's is left out.
	 */
	public Map<Integer, LobbyRules.DeckFacts> seatDeckFacts(UUID lobbyId) {
		Map<Integer, LobbyRules.DeckFacts> result = new java.util.HashMap<>();
		jdbc.sql("""
				SELECT s.seat, d.deleted_at IS NOT NULL AS trashed, v.id AS version_id,
				       (SELECT COUNT(*) FROM deck_version_cards dc WHERE dc.version_id = v.id AND dc.board = 'commander') AS commanders,
				       COALESCE((SELECT SUM(dc.quantity) FROM deck_version_cards dc
				                  WHERE dc.version_id = v.id AND dc.board IN ('commander', 'main')), 0) AS cards
				  FROM play_seats s
				  JOIN decks d ON d.id = s.deck_id AND d.owner_id = s.user_id
				  LEFT JOIN LATERAL (SELECT x.id FROM deck_versions x WHERE x.deck_id = d.id ORDER BY x.version_number DESC LIMIT 1) v ON TRUE
				 WHERE s.lobby_id = :lobby
				""")
				.param("lobby", lobbyId)
				.query((rs, n) -> result.put(rs.getInt("seat"), new LobbyRules.DeckFacts(rs.getBoolean("trashed"),
						rs.getObject("version_id", UUID.class), rs.getInt("commanders"), rs.getInt("cards"))))
				.list();
		return result;
	}

	/** Each seat's commanders, with the art the deck shows for them (the player's own when it has custom art). */
	public List<CommanderRow> commanders(UUID lobbyId) {
		return jdbc.sql("""
				SELECT s.seat, c.name,
				       CASE WHEN cp.id IS NOT NULL THEN '/api/custom-printings/' || cp.id || '/image'
				            ELSE NULLIF(COALESCE(p.image_art_crop, c.image_art_crop), '') END AS art
				  FROM play_seats s
				  JOIN deck_version_cards dc ON dc.board = 'commander' AND dc.version_id = """ + SEAT_VERSION + """
				  JOIN cards c ON c.id = dc.card_id
				  LEFT JOIN card_printings p ON p.scryfall_id = dc.printing_id
				  LEFT JOIN custom_printings cp ON cp.id = dc.custom_printing_id AND cp.user_id = s.user_id
				 WHERE s.lobby_id = :lobby
				 ORDER BY s.seat, c.name, dc.copy
				""")
				.param("lobby", lobbyId)
				.query((rs, n) -> new CommanderRow(rs.getInt("seat"), rs.getString("name"), rs.getString("art")))
				.list();
	}

	/**
	 * Every seat's commander and main board in the version fixed at the start. Set and collector number come from the
	 * pinned printing, or the card's default printing when the entry has none or shows custom art.
	 */
	public List<ExportRow> export(UUID lobbyId) {
		return jdbc.sql("""
				SELECT s.seat, c.name, dc.quantity, dc.board, c.has_back_face,
				       COALESCE(p.set_code, c.set_code) AS set_code,
				       COALESCE(p.collector_number, c.collector_number) AS collector_number,
				       COALESCE(p.image_normal, c.image_normal) AS image_normal,
				       COALESCE(p.image_art_crop, c.image_art_crop) AS image_art_crop,
				       cp.id AS custom_printing_id
				  FROM play_seats s
				  JOIN deck_version_cards dc ON dc.version_id = s.deck_version_id AND dc.board IN ('commander', 'main')
				  JOIN cards c ON c.id = dc.card_id
				  LEFT JOIN card_printings p ON p.scryfall_id = dc.printing_id
				  LEFT JOIN custom_printings cp ON cp.id = dc.custom_printing_id AND cp.user_id = s.user_id
				 WHERE s.lobby_id = :lobby
				 ORDER BY s.seat, CASE dc.board WHEN 'commander' THEN 0 ELSE 1 END, c.name, dc.copy
				""")
				.param("lobby", lobbyId)
				.query((rs, n) -> new ExportRow(rs.getInt("seat"), rs.getString("name"), rs.getString("set_code"),
						rs.getString("collector_number"), rs.getInt("quantity"), rs.getString("board"), rs.getString("image_normal"),
						rs.getString("image_art_crop"), rs.getBoolean("has_back_face"), rs.getObject("custom_printing_id", UUID.class)))
				.list();
	}

	private static LobbyRow mapLobby(ResultSet rs, int rowNum) throws SQLException {
		Timestamp started = rs.getTimestamp("started_at");
		Timestamp finished = rs.getTimestamp("finished_at");
		java.sql.Array winnerArray = rs.getArray("winner_seats");
		List<Integer> winners = winnerArray == null ? null
				: java.util.Arrays.stream((Object[]) winnerArray.getArray()).map(seat -> ((Number) seat).intValue()).toList();
		return new LobbyRow(
				rs.getObject("id", UUID.class),
				rs.getString("code"),
				rs.getString("name"),
				rs.getString("format"),
				rs.getInt("max_seats"),
				rs.getString("status"),
				rs.getObject("host_id", UUID.class),
				rs.getInt("version"),
				rs.getString("game_engine"),
				rs.getString("game_room"),
				rs.getTimestamp("created_at").toInstant(),
				started == null ? null : started.toInstant(),
				winners,
				finished == null ? null : finished.toInstant(),
				rs.getString("rule_level"));
	}
}
