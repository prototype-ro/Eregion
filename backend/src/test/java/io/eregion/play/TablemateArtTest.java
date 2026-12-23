package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import io.eregion.auth.UserRepository;
import io.eregion.custom.CustomPrintingRepository;
import io.eregion.deck.DeckDtos.CreateDeckRequest;
import io.eregion.deck.DeckDtos.DeckCardInput;
import io.eregion.deck.DeckDtos.SaveVersionRequest;
import io.eregion.deck.DeckRepository;
import io.eregion.deck.DeckService;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.support.PostgresTest;

/**
 * Custom art is private to its owner, but the players at a table must see each other's cards. A seated player can load
 * a tablemate's art while the lobby is open or playing, when it is in the deck the tablemate brought, and not otherwise.
 */
class TablemateArtTest extends PostgresTest {

	static LobbyService lobbies;
	static DeckService decks;
	static CustomPrintingRepository art;
	static TransactionTemplate tx;
	static UUID commander;
	static UUID bear;

	UUID owner;
	UUID mate;
	UUID stranger;

	@BeforeAll
	static void wire() {
		lobbies = new LobbyService(new LobbyRepository(jdbc), new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
		decks = new DeckService(new DeckRepository(jdbc, new JdbcTemplate(dataSource)), new UserRepository(jdbc));
		art = new CustomPrintingRepository(jdbc);
		tx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		commander = LobbyServiceTest.card("Art Test Commander", "Creature", "cmm", "1", "https://cards.scryfall.io/normal/front/a/a/c.jpg", false);
		bear = LobbyServiceTest.card("Art Test Bear", "Creature", "m10", "2", "https://cards.scryfall.io/normal/front/a/a/b.jpg", false);
	}

	@BeforeEach
	void players() {
		owner = LobbyServiceTest.user("Owner");
		mate = LobbyServiceTest.user("Mate");
		stranger = LobbyServiceTest.user("Stranger");
	}

	private <T> T inTx(java.util.function.Supplier<T> work) {
		return tx.execute(status -> work.get());
	}

	private UUID deck(UUID who, UUID commanderArt, UUID mainArt, UUID maybeArt) {
		return inTx(() -> decks.create(who, new CreateDeckRequest("Art deck", "commander", null, List.of(
				new DeckCardInput(commander, 1, "commander", null, List.of(), commanderArt, 1),
				new DeckCardInput(bear, 1, "main", null, List.of(), mainArt, 1),
				new DeckCardInput(bear, 1, "maybe", null, List.of(), maybeArt, 1))))).id();
	}

	/** The owner and the mate at an open table, each with a deck; the owner's deck shows the given art. */
	private String table(UUID ownerDeck) {
		String code = inTx(() -> lobbies.create(owner, new CreateLobbyRequest("Art", "freeform", 4))).code();
		inTx(() -> lobbies.join(code, mate));
		inTx(() -> lobbies.seat(code, owner, new SeatRequest(ownerDeck, true)));
		inTx(() -> lobbies.seat(code, mate, new SeatRequest(deck(mate, null, null, null), true)));
		return code;
	}

	private boolean sees(UUID viewer, UUID image) {
		return art.imageFor(image, viewer).isPresent();
	}

	@Test
	void aTablemateSeesArtInTheSeatedDeckWhileTheTableIsOpenOrPlaying() {
		UUID crown = LobbyServiceTest.art(owner, commander, "Crown");
		UUID claws = LobbyServiceTest.art(owner, bear, "Claws");
		String code = table(deck(owner, crown, claws, null));

		assertThat(sees(mate, crown)).as("commander, open").isTrue();
		assertThat(sees(mate, claws)).as("main board, open").isTrue();
		assertThat(sees(stranger, crown)).as("not seated").isFalse();
		assertThat(sees(null, crown)).as("signed out").isFalse();

		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room")));
		assertThat(sees(mate, crown)).as("playing").isTrue();

		inTx(() -> lobbies.leave(code, owner));
		assertThat(sees(mate, crown)).as("closed").isFalse();
		assertThat(sees(owner, crown)).as("the owner always").isTrue();
	}

	@Test
	void artOutsideTheSeatedDeckStaysPrivate() {
		UUID inDeck = LobbyServiceTest.art(owner, commander, "In the deck");
		UUID elsewhere = LobbyServiceTest.art(owner, commander, "In another deck");
		UUID maybe = LobbyServiceTest.art(owner, bear, "Maybe board");
		deck(owner, elsewhere, null, null);
		table(deck(owner, inDeck, null, maybe));

		assertThat(sees(mate, inDeck)).isTrue();
		assertThat(sees(mate, elsewhere)).as("in a deck the owner did not bring").isFalse();
		assertThat(sees(mate, maybe)).as("maybe board is not played").isFalse();
	}

	@Test
	void onceStartedOnlyTheArtOfTheDeckAsStartedIsShared() {
		UUID before = LobbyServiceTest.art(owner, commander, "Before");
		UUID after = LobbyServiceTest.art(owner, commander, "After");
		UUID ownerDeck = deck(owner, before, null, null);
		String code = table(ownerDeck);
		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room")));

		inTx(() -> decks.saveVersion(ownerDeck, owner, new SaveVersionRequest(null, List.of(
				new DeckCardInput(commander, 1, "commander", null, List.of(), after, 1)), 1, null)));

		assertThat(sees(mate, before)).as("in the version the game started with").isTrue();
		assertThat(sees(mate, after)).as("added after the start").isFalse();
	}

	@Test
	void sittingAtAnotherTableIsNotEnough() {
		UUID crown = LobbyServiceTest.art(owner, commander, "Crown");
		table(deck(owner, crown, null, null));
		String other = inTx(() -> lobbies.create(stranger, new CreateLobbyRequest("Other", "freeform", 4))).code();
		inTx(() -> lobbies.join(other, mate));

		assertThat(sees(stranger, crown)).isFalse();
	}

	@Test
	void aPlayerWhoLeftNoLongerSees() {
		UUID crown = LobbyServiceTest.art(owner, commander, "Crown");
		String code = table(deck(owner, crown, null, null));

		inTx(() -> lobbies.leave(code, mate));
		assertThat(sees(mate, crown)).isFalse();
	}

	@Test
	void aPlayerWhoLeftAGameInProgressNoLongerSees() {
		UUID crown = LobbyServiceTest.art(owner, commander, "Crown");
		String code = table(deck(owner, crown, null, null));
		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room-1")));
		assertThat(sees(mate, crown)).isTrue();

		inTx(() -> lobbies.leave(code, mate));

		assertThat(sees(mate, crown)).isFalse();
	}
}
