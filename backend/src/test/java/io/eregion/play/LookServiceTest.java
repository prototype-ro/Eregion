package io.eregion.play;

import static io.eregion.play.LobbyServiceTest.commanderDeck;
import static io.eregion.play.LobbyServiceTest.inTx;
import static io.eregion.play.LobbyServiceTest.status;
import static io.eregion.play.LobbyServiceTest.user;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;

import io.eregion.admin.AdminAccess;
import io.eregion.auth.UserRepository;
import io.eregion.common.AdvisoryLock;
import io.eregion.common.ApiException;
import io.eregion.custom.ArtStorage;
import io.eregion.custom.ArtUploads;
import io.eregion.deck.DeckRepository;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.LobbySeat;
import io.eregion.play.PlayDtos.Look;
import io.eregion.play.PlayDtos.LookChoice;
import io.eregion.play.PlayDtos.Looks;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.support.PostgresTest;

/**
 * Sleeves and playmats against a real database: uploads under the custom art rules, a deck's choice and the player's
 * defaults, what each seat shows, deleting, and who may load the images.
 */
class LookServiceTest extends PostgresTest {

	static LobbyService lobbies;
	static LookService looks;

	UUID owner;
	UUID mate;
	UUID stranger;

	private static byte[] png(int width, int height) {
		try {
			var out = new ByteArrayOutputStream();
			ImageIO.write(new java.awt.image.BufferedImage(width, height, java.awt.image.BufferedImage.TYPE_INT_RGB), "png", out);
			return out.toByteArray();
		}
		catch (IOException ex) {
			throw new IllegalStateException(ex);
		}
	}

	private static final byte[] SLEEVE_PNG = png(500, 700);
	private static final byte[] PLAYMAT_PNG = png(1200, 700);

	/** The shared upload rules, images kept in the database. */
	static LookService looks(String adminEmails, long perUserMb) {
		ArtStorage storage = new ArtStorage(jdbc, new AdvisoryLock(dataSource), "database", "", "auto", "", "", "", true);
		ArtUploads uploads = new ArtUploads(jdbc, storage, new AdminAccess(new UserRepository(jdbc), adminEmails),
				new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource), perUserMb, 20480);
		return new LookService(new LookRepository(jdbc), new DeckRepository(jdbc, new JdbcTemplate(dataSource)), uploads);
	}

	@BeforeAll
	static void wireAll() {
		LobbyServiceTest.wire();
		lobbies = new LobbyService(new LobbyRepository(jdbc), new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
		looks = looks("", 100);
	}

	@BeforeEach
	void players() {
		owner = user("Owner");
		mate = user("Mate");
		stranger = user("Stranger");
	}

	private Look upload(UUID who, String kind, byte[] image) throws IOException {
		return looks.upload(who, kind, " My  " + kind + " ", new MockMultipartFile("file", "x.png", "image/png", image));
	}

	private static Map<String, Object> body(Object... pairs) {
		Map<String, Object> body = new HashMap<>();
		for (int i = 0; i < pairs.length; i += 2) {
			body.put((String) pairs[i], pairs[i + 1]);
		}
		return body;
	}

	private boolean canSee(UUID viewer, UUID look) {
		try {
			inTx(() -> looks.image(look, viewer));
			return true;
		}
		catch (ApiException ex) {
			assertThat(ex.status()).isEqualTo(HttpStatus.NOT_FOUND);
			return false;
		}
	}

	/** The owner (seat 0) and the mate (seat 1) at an open Commander table; the owner brings the given deck. */
	private String table(UUID ownerDeck) {
		String code = inTx(() -> lobbies.create(owner, new CreateLobbyRequest("Looks", "commander", 4))).code();
		inTx(() -> lobbies.join(code, mate));
		inTx(() -> lobbies.seat(code, owner, new SeatRequest(ownerDeck, true)));
		inTx(() -> lobbies.seat(code, mate, new SeatRequest(commanderDeck(mate), true)));
		return code;
	}

	private LobbySeat seatOf(String code, UUID who) {
		return inTx(() -> lobbies.get(code, who)).seats().stream().filter(seat -> seat.userId().equals(who)).findFirst().orElseThrow();
	}

	private static String url(Look look) {
		return "/api/play/looks/" + look.id() + "/image";
	}

	// ---- the player's images ----

	@Test
	void aPlayerUploadsSleevesAndPlaymatsAndSeesThemListed() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look playmat = upload(owner, "playmat", PLAYMAT_PNG);

		Looks mine = inTx(() -> looks.list(owner));

		assertThat(mine.looks()).extracting(Look::id).containsExactly(sleeve.id(), playmat.id());
		assertThat(sleeve.kind()).isEqualTo("sleeve");
		assertThat(sleeve.label()).isEqualTo("My sleeve");
		assertThat(sleeve.image()).isEqualTo(url(sleeve));
		assertThat(sleeve.width()).isEqualTo(500);
		assertThat(playmat.height()).isEqualTo(700);
		assertThat(mine.defaultSleeveId()).isNull();
		assertThat(mine.defaultPlaymatId()).isNull();
		assertThat(inTx(() -> looks.list(stranger)).looks()).isEmpty();
		assertThat(looks.bytes(inTx(() -> looks.image(sleeve.id(), owner)))).containsExactly(SLEEVE_PNG);
	}

	@Test
	void uploadsFollowTheCustomArtRules() {
		assertThat(status(() -> upload(owner, "deckbox", SLEEVE_PNG))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> upload(owner, "sleeve", new byte[0]))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> upload(owner, "sleeve", "not an image".getBytes()))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void aPlayerKeepsAtMostFortyButAnAdminIsNotHeldToIt() throws IOException {
		String email = "looks-admin-" + UUID.randomUUID() + "@example.com";
		UUID admin = jdbc.sql("INSERT INTO users (email, password_hash, display_name, email_verified) VALUES (:e, 'x', 'Admin', true) RETURNING id").param("e", email)
				.query(UUID.class).single();
		for (UUID who : new UUID[] { owner, admin }) {
			jdbc.sql("""
					INSERT INTO play_looks (user_id, kind, label, content_type, data, size_bytes, width, height)
					SELECT :user, 'sleeve', 'old ' || n, 'image/png', '\\x00'::bytea, 1, 5, 7 FROM generate_series(1, 40) AS n
					""").param("user", who).update();
		}

		assertThatThrownBy(() -> upload(owner, "sleeve", SLEEVE_PNG)).isInstanceOf(ApiException.class).hasMessageContaining("40 sleeves and playmats");
		Look extra = looks(email, 100).upload(admin, "playmat", "", new MockMultipartFile("file", "x.png", "image/png", PLAYMAT_PNG));
		assertThat(extra.label()).isEqualTo("Playmat");
	}

	@Test
	void sleevesPlaymatsAndCustomArtShareOneBudgetPerPlayer() {
		UUID card = LobbyServiceTest.card("Looks Budget Card", "Creature", "m10", "9", "https://cards.scryfall.io/normal/front/b/b/b.jpg", false);
		jdbc.sql("""
				INSERT INTO custom_printings (user_id, card_id, label, content_type, data, size_bytes)
				VALUES (:user, :card, 'big', 'image/png', '\\x00'::bytea, 2 * 1024 * 1024)
				""").param("user", owner).param("card", card).update();

		assertThatThrownBy(() -> looks("", 1).upload(owner, "sleeve", "", new MockMultipartFile("file", "x.png", "image/png", SLEEVE_PNG)))
				.isInstanceOf(ApiException.class).hasMessageContaining("1 MB");
	}

	// ---- defaults and a deck's choice ----

	@Test
	void defaultsChangeOnlyWhatTheBodyNames() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look playmat = upload(owner, "playmat", PLAYMAT_PNG);

		assertThat(inTx(() -> looks.setDefaults(owner, body("sleeveId", sleeve.id().toString())))).isEqualTo(new LookChoice(sleeve.id(), null));
		assertThat(inTx(() -> looks.setDefaults(owner, body("playmatId", playmat.id().toString())))).isEqualTo(new LookChoice(sleeve.id(), playmat.id()));
		assertThat(inTx(() -> looks.setDefaults(owner, body("sleeveId", null)))).isEqualTo(new LookChoice(null, playmat.id()));
		Looks mine = inTx(() -> looks.list(owner));
		assertThat(mine.defaultSleeveId()).isNull();
		assertThat(mine.defaultPlaymatId()).isEqualTo(playmat.id());
	}

	@Test
	void onlyYourOwnImageOfTheRightKind() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look playmat = upload(owner, "playmat", PLAYMAT_PNG);
		Look othersSleeve = upload(stranger, "sleeve", SLEEVE_PNG);
		UUID deck = commanderDeck(owner);

		assertThat(status(() -> inTx(() -> looks.setDefaults(owner, body("sleeveId", playmat.id().toString()))))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> inTx(() -> looks.setDefaults(owner, body("sleeveId", othersSleeve.id().toString()))))).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(() -> inTx(() -> looks.setDeckLook(owner, deck, body("playmatId", sleeve.id().toString()))))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> inTx(() -> looks.setDeckLook(stranger, deck, body("sleeveId", othersSleeve.id().toString()))))).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(() -> inTx(() -> looks.deckLook(stranger, deck)))).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(() -> inTx(() -> {
			looks.delete(stranger, sleeve.id());
			return null;
		}))).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aDeckChoosesItsOwnAndItDoesNotMakeANewVersion() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		UUID deck = commanderDeck(owner);
		int versions = jdbc.sql("SELECT COUNT(*) FROM deck_versions WHERE deck_id = :d").param("d", deck).query(Integer.class).single();

		assertThat(inTx(() -> looks.setDeckLook(owner, deck, body("sleeveId", sleeve.id().toString())))).isEqualTo(new LookChoice(sleeve.id(), null));
		assertThat(inTx(() -> looks.deckLook(owner, deck))).isEqualTo(new LookChoice(sleeve.id(), null));
		assertThat(jdbc.sql("SELECT COUNT(*) FROM deck_versions WHERE deck_id = :d").param("d", deck).query(Integer.class).single()).isEqualTo(versions);
		assertThat(inTx(() -> looks.setDeckLook(owner, deck, body("sleeveId", null)))).isEqualTo(new LookChoice(null, null));
	}

	// ---- what a seat shows ----

	@Test
	void aSeatShowsTheDecksChoiceElseTheDefaultElseNothing() throws IOException {
		Look defaultSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look deckSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look defaultPlaymat = upload(owner, "playmat", PLAYMAT_PNG);
		inTx(() -> looks.setDefaults(owner, body("sleeveId", defaultSleeve.id().toString(), "playmatId", defaultPlaymat.id().toString())));
		UUID deck = commanderDeck(owner);
		inTx(() -> looks.setDeckLook(owner, deck, body("sleeveId", deckSleeve.id().toString())));

		String code = table(deck);

		LobbySeat seat = seatOf(code, owner);
		assertThat(seat.sleeve()).isEqualTo(url(deckSleeve));
		assertThat(seat.playmat()).isEqualTo(url(defaultPlaymat));
		assertThat(seatOf(code, mate).sleeve()).isNull();
		assertThat(seatOf(code, mate).playmat()).isNull();

		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room-1")));
		DeckExport export = inTx(() -> lobbies.decks(code, owner)).get(0);
		assertThat(export.sleeve()).isEqualTo(url(deckSleeve));
		assertThat(export.playmat()).isEqualTo(url(defaultPlaymat));
		assertThat(inTx(() -> lobbies.decks(code, mate))).as("a tablemate gets their own deck only; the owner's look is on the lobby's seat")
				.extracting(DeckExport::seat).containsExactly(1);
		DeckExport forBridge = inTx(() -> lobbies.bridgeLobby(code)).decks().get(0);
		assertThat(forBridge.sleeve()).isEqualTo(url(deckSleeve));
		assertThat(inTx(() -> lobbies.bridgeLobby(code)).lobby().seats().get(0).playmat()).isEqualTo(url(defaultPlaymat));
	}

	@Test
	void aSeatWithoutADeckYetShowsTheDefaults() throws IOException {
		Look sleeve = upload(mate, "sleeve", SLEEVE_PNG);
		inTx(() -> looks.setDefaults(mate, body("sleeveId", sleeve.id().toString())));
		String code = inTx(() -> lobbies.create(owner, new CreateLobbyRequest("Looks", "commander", 4))).code();
		inTx(() -> lobbies.join(code, mate));

		assertThat(seatOf(code, mate).sleeve()).isEqualTo(url(sleeve));
	}

	@Test
	void deletingAnImageFallsBackWithoutBreakingDecksOrTables() throws IOException {
		Look defaultSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look deckSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		inTx(() -> looks.setDefaults(owner, body("sleeveId", defaultSleeve.id().toString())));
		UUID deck = commanderDeck(owner);
		inTx(() -> looks.setDeckLook(owner, deck, body("sleeveId", deckSleeve.id().toString())));
		String code = table(deck);
		int version = inTx(() -> lobbies.get(code, mate)).version();

		inTx(() -> {
			looks.delete(owner, deckSleeve.id());
			return null;
		});

		assertThat(inTx(() -> looks.deckLook(owner, deck))).isEqualTo(new LookChoice(null, null));
		assertThat(seatOf(code, owner).sleeve()).isEqualTo(url(defaultSleeve));
		assertThat(inTx(() -> lobbies.get(code, mate)).version()).isGreaterThan(version);

		inTx(() -> {
			looks.delete(owner, defaultSleeve.id());
			return null;
		});

		assertThat(inTx(() -> looks.list(owner)).defaultSleeveId()).isNull();
		assertThat(seatOf(code, owner).sleeve()).isNull();
		assertThat(inTx(() -> lobbies.get(code, mate)).seats()).hasSize(2);
	}

	@Test
	void changingTheLookMovesTheTablesVersionOn() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		String code = table(commanderDeck(owner));
		int version = inTx(() -> lobbies.get(code, mate)).version();

		inTx(() -> looks.setDefaults(owner, body("sleeveId", sleeve.id().toString())));

		Lobby after = inTx(() -> lobbies.get(code, mate));
		assertThat(after.version()).isGreaterThan(version);
		assertThat(after.seats().get(0).sleeve()).isEqualTo(url(sleeve));
	}

	// ---- who may load an image ----

	@Test
	void theOwnerAlwaysSeesTheirOwnAndAStrangerNever() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);

		assertThat(canSee(owner, sleeve.id())).isTrue();
		assertThat(canSee(stranger, sleeve.id())).isFalse();
		assertThat(canSee(null, sleeve.id())).isFalse();
		assertThat(canSee(owner, UUID.randomUUID())).isFalse();
	}

	@Test
	void aTablemateSeesOnlyWhatTheOwnersSeatShows() throws IOException {
		Look defaultSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look deckSleeve = upload(owner, "sleeve", SLEEVE_PNG);
		Look defaultPlaymat = upload(owner, "playmat", PLAYMAT_PNG);
		Look unused = upload(owner, "playmat", PLAYMAT_PNG);
		inTx(() -> looks.setDefaults(owner, body("sleeveId", defaultSleeve.id().toString(), "playmatId", defaultPlaymat.id().toString())));
		UUID deck = commanderDeck(owner);
		inTx(() -> looks.setDeckLook(owner, deck, body("sleeveId", deckSleeve.id().toString())));

		assertThat(canSee(mate, deckSleeve.id())).as("not seated together yet").isFalse();
		String code = table(deck);

		assertThat(canSee(mate, deckSleeve.id())).as("the deck's sleeve").isTrue();
		assertThat(canSee(mate, defaultPlaymat.id())).as("the default playmat, as the deck chose none").isTrue();
		assertThat(canSee(mate, defaultSleeve.id())).as("the default sleeve, which the deck's choice replaces").isFalse();
		assertThat(canSee(mate, unused.id())).as("an image the seat does not show").isFalse();
		assertThat(canSee(stranger, deckSleeve.id())).isFalse();

		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room-1")));
		assertThat(canSee(mate, deckSleeve.id())).as("while playing").isTrue();

		inTx(() -> lobbies.leave(code, mate));
		assertThat(canSee(mate, deckSleeve.id())).as("after leaving").isFalse();
	}

	@Test
	void nothingIsSharedOnceTheTableCloses() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		inTx(() -> looks.setDefaults(owner, body("sleeveId", sleeve.id().toString())));
		String code = table(commanderDeck(owner));
		assertThat(canSee(mate, sleeve.id())).isTrue();

		inTx(() -> lobbies.start(code, owner, new StartRequest("xmage", "room-1")));
		inTx(() -> lobbies.finish(code, java.util.List.of(0)));

		assertThat(canSee(mate, sleeve.id())).isFalse();
		assertThat(canSee(owner, sleeve.id())).isTrue();
	}

	@Test
	void aKickedPlayerSeesNothingMore() throws IOException {
		Look sleeve = upload(owner, "sleeve", SLEEVE_PNG);
		inTx(() -> looks.setDefaults(owner, body("sleeveId", sleeve.id().toString())));
		String code = table(commanderDeck(owner));

		inTx(() -> lobbies.kick(code, owner, mate));

		assertThat(canSee(mate, sleeve.id())).isFalse();
	}
}
