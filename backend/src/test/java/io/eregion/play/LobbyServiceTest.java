package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.assertj.core.api.Assertions.tuple;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import io.eregion.auth.UserRepository;
import io.eregion.common.ApiException;
import io.eregion.deck.DeckDtos.CreateDeckRequest;
import io.eregion.deck.DeckDtos.DeckCardInput;
import io.eregion.deck.DeckDtos.SaveVersionRequest;
import io.eregion.deck.DeckRepository;
import io.eregion.deck.DeckService;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.ExportCard;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.LobbySeat;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.support.PostgresTest;

/** Lobbies against a real database: joining, seats, ready, starting, the deck export, leaving and idle lobbies closing. */
class LobbyServiceTest extends PostgresTest {

	static final String DELVER_FRONT = "https://cards.scryfall.io/normal/front/1/1/delver.jpg";

	static LobbyService service;
	static DeckService decks;
	static TransactionTemplate tx;
	static UUID commander;
	static UUID delver;
	static UUID sol;
	static UUID forest;
	static UUID solPrinting;

	UUID host;
	UUID anna;
	UUID bert;
	UUID stranger;

	@BeforeAll
	static void wire() {
		service = new LobbyService(new LobbyRepository(jdbc), new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
		decks = new DeckService(new DeckRepository(jdbc, new JdbcTemplate(dataSource)), new UserRepository(jdbc));
		tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		commander = card("Lobby Test Commander", "Legendary Creature", "Creature", "cmm", "17", "https://cards.scryfall.io/normal/front/c/c/commander.jpg", false);
		forest = card("Lobby Test Forest", "Basic Land", "Land", "cmm", "440", "https://cards.scryfall.io/normal/front/f/f/forest.jpg", false);
		delver = card("Lobby Test Delver", "Creature", "mid", "51", DELVER_FRONT, true);
		sol = card("Lobby Test Sol Ring", "Artifact", "cmm", "400", "https://cards.scryfall.io/normal/front/s/s/sol.jpg", false);
		solPrinting = UUID.randomUUID();
		jdbc.sql("""
				INSERT INTO card_printings (scryfall_id, card_id, set_code, set_name, collector_number, image_normal, image_art_crop)
				VALUES (:id, :card, 'lea', 'Alpha', '270', 'https://cards.scryfall.io/normal/front/s/s/sol-lea.jpg', 'https://cards.scryfall.io/art_crop/front/s/s/sol-lea.jpg')
				""").param("id", solPrinting).param("card", sol).update();
	}

	@BeforeEach
	void players() {
		host = user("Host");
		anna = user("Anna");
		bert = user("Bert");
		stranger = user("Stranger");
	}

	// ---- fixtures ----

	static UUID user(String name) {
		return jdbc.sql("INSERT INTO users (email, password_hash, display_name, email_verified) VALUES (:email, 'x', :name, true) RETURNING id")
				.param("email", "lobby-" + UUID.randomUUID() + "@example.com").param("name", name).query(UUID.class).single();
	}

	static UUID card(String name, String type, String set, String number, String normal, boolean backFace) {
		return card(name, type, type, set, number, normal, backFace);
	}

	/** typeLine is what the Commander rules read (Legendary, Basic); type is one of the catalogue's primary types. */
	static UUID card(String name, String typeLine, String type, String set, String number, String normal, boolean backFace) {
		return jdbc.sql("""
				INSERT INTO cards (scryfall_id, name, type_line, primary_type, commander_legality, set_code, collector_number,
				                   image_normal, image_art_crop, has_back_face)
				VALUES (gen_random_uuid(), :name, :typeLine, :type, 'legal', :set, :number, :normal, replace(:normal, '/normal/', '/art_crop/'), :back)
				ON CONFLICT (lower(name)) DO UPDATE SET name = EXCLUDED.name, type_line = EXCLUDED.type_line RETURNING id
				""").param("name", name).param("typeLine", typeLine).param("type", type).param("set", set).param("number", number)
				.param("normal", normal).param("back", backFace).query(UUID.class).single();
	}

	static UUID art(UUID owner, UUID card, String label) {
		return jdbc.sql("""
				INSERT INTO custom_printings (user_id, card_id, label, content_type, data, size_bytes)
				VALUES (:user, :card, :label, 'image/png', '\\x00'::bytea, 1) RETURNING id
				""").param("user", owner).param("card", card).param("label", label).query(UUID.class).single();
	}

	static DeckCardInput entry(UUID card, int quantity, String board, UUID printing, UUID custom, int copy) {
		return new DeckCardInput(card, quantity, board, printing, List.of(), custom, copy);
	}

	/** A legal Commander deck of 100 cards: the commander, Sol Ring, a Delver and 97 Forests. */
	static UUID commanderDeck(UUID owner) {
		return commanderDeck(owner, 97);
	}

	/** The same deck with this many Forests: any number but 97 leaves it over or short of 100 cards. */
	static UUID commanderDeck(UUID owner, int forests) {
		List<DeckCardInput> cards = new java.util.ArrayList<>(List.of(entry(commander, 1, "commander", null, null, 1),
				entry(sol, 1, "main", null, null, 1), entry(delver, 1, "main", null, null, 1)));
		// An entry holds at most 99 copies, so a bigger pile is split over two.
		cards.add(entry(forest, Math.min(forests, 99), "main", null, null, 1));
		if (forests > 99) {
			cards.add(entry(forest, forests - 99, "main", null, null, 2));
		}
		return inTx(() -> decks.create(owner, new CreateDeckRequest("Deck of " + owner, "commander", null, cards))).id();
	}

	static <T> T inTx(Supplier<T> work) {
		return tx.execute(status -> work.get());
	}

	static HttpStatus status(ThrowingCallable call) {
		return catchThrowableOfType(ApiException.class, call).status();
	}

	Lobby open(UUID by, String format, int seats) {
		return inTx(() -> service.create(by, new CreateLobbyRequest("Friday", format, seats)));
	}

	Lobby join(String code, UUID who) {
		return inTx(() -> service.join(code, who));
	}

	Lobby seat(String code, UUID who, UUID deck, Boolean ready) {
		return inTx(() -> service.seat(code, who, new SeatRequest(deck, ready)));
	}

	Lobby start(String code, UUID who) {
		return inTx(() -> service.start(code, who, new StartRequest("xmage", "room-1")));
	}

	/** Host and Anna seated with Commander decks and both ready. */
	String readyTable() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);
		seat(code, anna, commanderDeck(anna), true);
		return code;
	}

	// ---- tests ----

	@Test
	void theHostOpensALobbyAndTakesSeatZero() {
		Lobby lobby = open(host, "commander", 4);

		assertThat(lobby.code()).hasSize(8);
		assertThat(lobby.status()).isEqualTo("open");
		assertThat(lobby.hostUserId()).isEqualTo(host);
		assertThat(lobby.maxSeats()).isEqualTo(4);
		assertThat(lobby.startedAt()).isNull();
		assertThat(lobby.game()).isNull();
		assertThat(lobby.seats()).singleElement().satisfies(seat -> {
			assertThat(seat.seat()).isZero();
			assertThat(seat.userId()).isEqualTo(host);
			assertThat(seat.displayName()).isEqualTo("Host");
			assertThat(seat.you()).isTrue();
			assertThat(seat.ready()).isFalse();
		});
		assertThat(inTx(() -> service.mine(host))).extracting(Lobby::code).contains(lobby.code());
	}

	@Test
	void aNewTableIsRelaxedAndOnlyTheHostChangesItsRulesBeforeTheStart() {
		Lobby lobby = open(host, "commander", 4);
		assertThat(lobby.ruleLevel()).isEqualTo("relaxed");
		Lobby strict = inTx(() -> service.create(anna, new CreateLobbyRequest("Strict", "commander", 2, "Strict")));
		assertThat(strict.ruleLevel()).isEqualTo("strict");
		assertThat(status(() -> service.create(anna, new CreateLobbyRequest("Bad", "commander", 2, "lawless"))))
				.isEqualTo(HttpStatus.BAD_REQUEST);

		join(lobby.code(), anna);
		assertThat(status(() -> inTx(() -> service.rules(lobby.code(), anna, "free")))).isEqualTo(HttpStatus.FORBIDDEN);
		Lobby free = inTx(() -> service.rules(lobby.code(), host, "free"));
		assertThat(free.ruleLevel()).isEqualTo("free");
		assertThat(free.version()).isGreaterThan(lobby.version());
		assertThat(inTx(() -> service.get(lobby.code(), anna)).ruleLevel()).isEqualTo("free");
		assertThat(status(() -> inTx(() -> service.rules(lobby.code(), host, "lawless")))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void anyoneSignedInWithTheCodeCanReadButAWrongCodeFindsNothing() {
		Lobby lobby = open(host, "freeform", 2);

		Lobby seen = inTx(() -> service.get(lobby.code(), stranger));
		assertThat(seen.seats()).singleElement().extracting(LobbySeat::you).isEqualTo(false);
		assertThatThrownBy(() -> service.get("zzzzzzzz", stranger)).isInstanceOf(LobbyService.UnknownLobby.class);
	}

	@Test
	void everyChangeMovesTheVersionOnAndReadingDoesNot() {
		Lobby lobby = open(host, "commander", 4);
		int first = lobby.version();

		assertThat(inTx(() -> service.get(lobby.code(), anna)).version()).isEqualTo(first);
		int joined = join(lobby.code(), anna).version();
		assertThat(joined).isGreaterThan(first);
		assertThat(join(lobby.code(), anna).version()).as("joining twice changes nothing").isEqualTo(joined);
		int seated = seat(lobby.code(), anna, commanderDeck(anna), null).version();
		assertThat(seated).isGreaterThan(joined);
		assertThat(seat(lobby.code(), anna, null, null).version()).as("an empty seat change changes nothing").isEqualTo(seated);
	}

	@Test
	void aFullTableTurnsPlayersAway() {
		String code = open(host, "freeform", 2).code();
		join(code, anna);

		assertThat(status(() -> join(code, bert))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aFreedSeatGoesToTheNextPlayer() {
		String code = open(host, "freeform", 4).code();
		join(code, anna);
		join(code, bert);
		inTx(() -> service.leave(code, anna));

		Lobby lobby = join(code, stranger);
		assertThat(lobby.seats()).extracting(LobbySeat::seat, LobbySeat::displayName)
				.containsExactly(tuple(0, "Host"), tuple(1, "Stranger"),
						tuple(2, "Bert"));
	}

	@Test
	void aPlayerBringsOnlyTheirOwnDeck() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		UUID hostsDeck = commanderDeck(host);

		assertThat(status(() -> seat(code, anna, hostsDeck, null))).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(() -> seat(code, stranger, commanderDeck(stranger), null))).as("not seated").isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void aLegalDeckIsPlayableAndASeatWithoutADeckSaysNothing() {
		String code = open(host, "commander", 4).code();

		LobbySeat empty = inTx(() -> service.get(code, host)).seats().get(0);
		assertThat(empty.deckPlayable()).isNull();
		assertThat(empty.deckProblems()).isEmpty();
		LobbySeat seated = seat(code, host, commanderDeck(host), null).seats().get(0);
		assertThat(seated.deckPlayable()).isTrue();
		assertThat(seated.deckProblems()).isEmpty();
	}

	@Test
	void aCommanderTableSeatsADeckOfTheWrongSizeButSaysWhyAndRefusesReady() {
		String code = open(host, "commander", 4).code();
		UUID tooBig = commanderDeck(host, 126);

		LobbySeat seated = seat(code, host, tooBig, null).seats().get(0);
		assertThat(seated.deckId()).as("it may be chosen").isEqualTo(tooBig);
		assertThat(seated.deckPlayable()).isFalse();
		assertThat(seated.deckProblems()).containsExactly(new PlayDtos.DeckProblem("size", 129, 100, List.of()));
		assertThat(inTx(() -> service.get(code, anna)).seats().get(0).deckProblems()).as("everyone at the table sees it").hasSize(1);
		ApiException refusal = catchThrowableOfType(ApiException.class, () -> seat(code, host, null, true));
		assertThat(refusal.status()).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(refusal).hasMessage("This deck is not legal in Commander: 29 cards over 100");
		assertThat(seat(open(host, "freeform", 2).code(), host, tooBig, true).seats().get(0))
				.as("freeform takes it").extracting(LobbySeat::ready, LobbySeat::deckPlayable).containsExactly(true, true);
	}

	@Test
	void aCommanderTableSaysADeckHasNoCommander() {
		String code = open(host, "commander", 4).code();
		UUID noCommander = inTx(() -> decks.create(host, new CreateDeckRequest("No commander", "commander", null,
				List.of(entry(sol, 1, "main", null, null, 1), entry(forest, 99, "main", null, null, 1))))).id();

		LobbySeat seated = seat(code, host, noCommander, null).seats().get(0);
		assertThat(seated.deckProblems()).extracting(PlayDtos.DeckProblem::code).containsExactly("no_commander");
		assertThatThrownBy(() -> seat(code, host, null, true)).isInstanceOf(ApiException.class).hasMessageContaining("No commander");
		assertThat(seat(open(host, "freeform", 2).code(), host, noCommander, true).seats().get(0).ready()).as("freeform takes it").isTrue();
	}

	@Test
	void aDeckThatBecameIllegalAfterReadyStopsTheStartAndFixingItShowsWithoutASeatChange() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);
		UUID annas = commanderDeck(anna);
		seat(code, anna, annas, true);
		List<DeckCardInput> legal = List.of(entry(commander, 1, "commander", null, null, 1), entry(forest, 99, "main", null, null, 1));
		List<DeckCardInput> short2 = List.of(entry(commander, 1, "commander", null, null, 1), entry(forest, 97, "main", null, null, 1));

		inTx(() -> decks.saveVersion(annas, anna, new SaveVersionRequest(null, short2, 1, null)));
		LobbySeat annasSeat = inTx(() -> service.get(code, host)).seats().get(1);
		assertThat(annasSeat.ready()).isTrue();
		assertThat(annasSeat.deckProblems()).containsExactly(new PlayDtos.DeckProblem("size", 98, 100, List.of()));
		ApiException refusal = catchThrowableOfType(ApiException.class, () -> start(code, host));
		assertThat(refusal.status()).isEqualTo(HttpStatus.CONFLICT);
		assertThat(refusal).hasMessage("Anna's deck is not legal in Commander: 2 cards short of 100");

		inTx(() -> decks.saveVersion(annas, anna, new SaveVersionRequest(null, legal, 2, null)));
		assertThat(inTx(() -> service.get(code, host)).seats().get(1).deckPlayable()).isTrue();
		assertThat(start(code, host).status()).isEqualTo("started");
	}

	@Test
	void changingDeckClearsReady() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		UUID first = commanderDeck(anna);
		UUID second = commanderDeck(anna);
		seat(code, anna, first, true);

		LobbySeat after = seat(code, anna, second, null).seats().get(1);
		assertThat(after.deckId()).isEqualTo(second);
		assertThat(after.ready()).isFalse();
		assertThat(after.deckName()).startsWith("Deck of");
		assertThat(after.commanders()).extracting(PlayDtos.Commander::name).containsExactly("Lobby Test Commander");
	}

	@Test
	void theGameStartsWhenEveryoneIsReady() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);

		assertThat(status(() -> start(code, anna))).as("only the host").isEqualTo(HttpStatus.FORBIDDEN);
		assertThatThrownBy(() -> start(code, host)).hasMessage("Waiting for Anna to be ready");
		seat(code, anna, commanderDeck(anna), true);

		Lobby started = start(code, host);
		assertThat(started.status()).isEqualTo("started");
		assertThat(started.startedAt()).isNotNull();
		assertThat(started.game()).isEqualTo(new PlayDtos.Game("xmage", "room-1"));
		assertThat(status(() -> start(code, host))).as("once").isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> join(code, bert))).as("no joining a game in progress").isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> seat(code, anna, null, false))).as("seats are fixed").isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aGameNeedsTwoPlayers() {
		String code = open(host, "commander", 4).code();
		seat(code, host, commanderDeck(host), true);

		assertThatThrownBy(() -> start(code, host)).hasMessageContaining("at least 2 players");
	}

	@Test
	void aDeckTrashedAfterReadyStopsTheStart() {
		String code = open(host, "commander", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);
		UUID annas = commanderDeck(anna);
		seat(code, anna, annas, true);
		jdbc.sql("UPDATE decks SET deleted_at = now() WHERE id = :d").param("d", annas).update();

		assertThatThrownBy(() -> start(code, host)).isInstanceOf(ApiException.class).hasMessage("Anna's deck is in the trash");
	}

	@Test
	void theExportIsTheDeckAsStartedWithRealPrintingsAndPerCopyArt() {
		// Freeform: Anna's small deck with three Delvers is no legal Commander deck, and the export is the same either way.
		String code = open(host, "freeform", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);
		UUID khamul = art(anna, delver, "Khamul");
		UUID crown = art(anna, commander, "Crowned");
		UUID annas = inTx(() -> decks.create(anna, new CreateDeckRequest("Anna's", "commander", null, List.of(
				entry(commander, 1, "commander", null, crown, 1),
				entry(sol, 1, "main", solPrinting, null, 1),
				entry(delver, 2, "main", null, null, 1),
				entry(delver, 1, "main", null, khamul, 2),
				entry(sol, 1, "maybe", null, null, 1))))).id();
		seat(code, anna, annas, true);

		assertThat(status(() -> inTx(() -> service.decks(code, anna)))).as("not before the start").isEqualTo(HttpStatus.CONFLICT);
		start(code, host);
		assertThat(status(() -> inTx(() -> service.decks(code, stranger)))).as("not for strangers").isEqualTo(HttpStatus.FORBIDDEN);

		// Edits after the start do not reach the game.
		inTx(() -> decks.saveVersion(annas, anna, new SaveVersionRequest(null, List.of(entry(commander, 1, "commander", null, null, 1)), 1, null)));

		// A player gets their own deck and never a tablemate's; only the bridge reads every seat.
		assertThat(inTx(() -> service.decks(code, host))).extracting(DeckExport::seat).containsExactly(0);
		assertThat(inTx(() -> service.decks(code, host)).toString()).doesNotContain("Anna's").doesNotContain(khamul.toString()).doesNotContain(crown.toString());
		assertThat(inTx(() -> service.bridgeLobby(code)).decks()).extracting(DeckExport::seat).containsExactly(0, 1);
		List<DeckExport> exports = inTx(() -> service.decks(code, anna));
		assertThat(exports).extracting(DeckExport::seat).containsExactly(1);
		DeckExport annasExport = exports.get(0);
		assertThat(annasExport).as("the same export the bridge gets for this seat").isEqualTo(inTx(() -> service.bridgeLobby(code)).decks().get(1));
		assertThat(annasExport.deckId()).isEqualTo(annas);
		assertThat(annasExport.deckName()).isEqualTo("Anna's");
		assertThat(annasExport.cards()).extracting(card -> card.board() + " " + card.name() + " x" + card.quantity() + " " + card.setCode() + "/" + card.collectorNumber())
				.containsExactly(
						"commander Lobby Test Commander x1 cmm/17",
						"main Lobby Test Delver x2 mid/51",
						"main Lobby Test Delver x1 mid/51",
						"main Lobby Test Sol Ring x1 lea/270");
		ExportCard crowned = annasExport.cards().get(0);
		assertThat(crowned.image().custom()).isTrue();
		assertThat(crowned.image().normal()).isEqualTo("/api/custom-printings/" + crown + "/image");
		ExportCard printedDelver = annasExport.cards().get(1);
		assertThat(printedDelver.image().custom()).isFalse();
		assertThat(printedDelver.image().normal()).isEqualTo(DELVER_FRONT);
		assertThat(printedDelver.image().back()).isEqualTo("https://cards.scryfall.io/normal/back/1/1/delver.jpg");
		ExportCard khamulDelver = annasExport.cards().get(2);
		assertThat(khamulDelver.image().normal()).isEqualTo("/api/custom-printings/" + khamul + "/image");
		assertThat(khamulDelver.image().back()).as("the back stays the real card's").isEqualTo("https://cards.scryfall.io/normal/back/1/1/delver.jpg");
		assertThat(annasExport.cards().get(3).image().normal()).isEqualTo("https://cards.scryfall.io/normal/front/s/s/sol-lea.jpg");
	}

	@Test
	void theHostRemovesAPlayerWhoCannotComeBack() {
		String code = open(host, "freeform", 4).code();
		join(code, anna);

		assertThat(status(() -> inTx(() -> service.kick(code, anna, host)))).isEqualTo(HttpStatus.FORBIDDEN);
		Lobby after = inTx(() -> service.kick(code, host, anna));
		assertThat(after.seats()).extracting(LobbySeat::userId).containsExactly(host);
		assertThat(status(() -> join(code, anna))).isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void theHostLeavingClosesTheLobby() {
		String code = readyTable();

		Lobby closed = inTx(() -> service.leave(code, host));
		assertThat(closed.status()).isEqualTo("closed");
		assertThat(inTx(() -> service.get(code, anna)).status()).as("still readable").isEqualTo("closed");
		assertThat(inTx(() -> service.mine(anna))).extracting(Lobby::code).doesNotContain(code);
		assertThat(status(() -> join(code, bert))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aPlayerLeavingAStartedGameLeavesItsExport() {
		String code = readyTable();
		start(code, host);

		inTx(() -> service.leave(code, anna));
		assertThat(inTx(() -> service.bridgeLobby(code)).decks()).extracting(DeckExport::seat).containsExactly(0);
		assertThat(status(() -> inTx(() -> service.decks(code, anna)))).as("no longer a player").isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void idleLobbiesCloseOpenOrPlaying() {
		String idleOpen = open(host, "freeform", 2).code();
		String idlePlaying = readyTable();
		start(idlePlaying, host);
		String fresh = open(host, "freeform", 2).code();
		String closedAlready = open(host, "freeform", 2).code();
		inTx(() -> service.leave(closedAlready, host));
		for (String code : List.of(idleOpen, idlePlaying, closedAlready)) {
			jdbc.sql("UPDATE play_lobbies SET updated_at = now() - interval '13 hours' WHERE code = :c").param("c", code).update();
		}
		jdbc.sql("UPDATE play_lobbies SET updated_at = now() - interval '11 hours' WHERE code = :c").param("c", fresh).update();
		int closedVersion = inTx(() -> service.get(closedAlready, host)).version();

		LobbyCloser closer = new LobbyCloser(new LobbyRepository(jdbc), new io.eregion.common.AdvisoryLock(dataSource), 12);
		closer.closeIdle(Instant.now());

		assertThat(inTx(() -> service.get(idleOpen, host)).status()).isEqualTo("closed");
		assertThat(inTx(() -> service.get(idlePlaying, host)).status()).isEqualTo("closed");
		assertThat(inTx(() -> service.get(fresh, host)).status()).isEqualTo("open");
		assertThat(inTx(() -> service.get(closedAlready, host)).version()).as("a closed lobby is left alone").isEqualTo(closedVersion);
	}

	@Test
	void theGamePinsTheVersionThatWasCheckedEvenIfTheDeckIsSavedMeanwhile() {
		UUID annas = commanderDeck(anna);
		java.util.concurrent.atomic.AtomicReference<UUID> sneakInto = new java.util.concurrent.atomic.AtomicReference<>();
		java.util.concurrent.atomic.AtomicReference<UUID> checked = new java.util.concurrent.atomic.AtomicReference<>();
		// Another tab saves Anna's deck, without its commander, right after the start checked it.
		LobbyRepository racing = new LobbyRepository(jdbc) {
			@Override
			public java.util.Optional<LobbyRules.DeckFacts> deckFacts(UUID deckId, UUID ownerId) {
				var facts = super.deckFacts(deckId, ownerId);
				if (deckId != null && deckId.equals(sneakInto.get())) {
					sneakInto.set(null);
					checked.set(latestVersion(deckId));
					decks.saveVersion(deckId, ownerId, new SaveVersionRequest(null, List.of(entry(sol, 1, "main", null, null, 1)), 1, null));
				}
				return facts;
			}
		};
		LobbyService racingService = new LobbyService(racing, new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
		String code = open(host, "commander", 4).code();
		join(code, anna);
		seat(code, host, commanderDeck(host), true);
		seat(code, anna, annas, true);

		sneakInto.set(annas);
		inTx(() -> racingService.start(code, host, new StartRequest("xmage", "room-1")));

		assertThat(checked.get()).as("the save between the check and the pin happened").isNotNull();
		assertThat(latestVersion(annas)).isNotEqualTo(checked.get());
		UUID pinned = jdbc.sql("SELECT s.deck_version_id FROM play_seats s JOIN play_lobbies l ON l.id = s.lobby_id WHERE l.code = :code AND s.user_id = :u")
				.param("code", code).param("u", anna).query(UUID.class).single();
		assertThat(pinned).isEqualTo(checked.get());
		assertThat(inTx(() -> service.decks(code, anna)).get(0).cards()).extracting(ExportCard::board).contains("commander");
	}

	static UUID latestVersion(UUID deckId) {
		return jdbc.sql("SELECT id FROM deck_versions WHERE deck_id = :d ORDER BY version_number DESC LIMIT 1").param("d", deckId).query(UUID.class).single();
	}
}
