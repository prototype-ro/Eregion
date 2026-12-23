package io.eregion.play;

import static io.eregion.play.LobbyServiceTest.commanderDeck;
import static io.eregion.play.LobbyServiceTest.inTx;
import static io.eregion.play.LobbyServiceTest.status;
import static io.eregion.play.LobbyServiceTest.user;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import io.eregion.play.PlayDtos.BridgeLobby;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.LobbySeat;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.play.PlayDtos.Ticket;
import io.eregion.support.PostgresTest;

/** What the play bridge gets from the lobby side: a player's ticket, the game to set up, and the end of the game. */
class BridgeServiceTest extends PostgresTest {

	private static final String TICKET_SECRET = "bridge-test-ticket-secret-long-enough-0123456789";

	static LobbyService service;

	UUID host;
	UUID anna;
	UUID stranger;

	@BeforeAll
	static void wireAll() {
		LobbyServiceTest.wire();
		service = new LobbyService(new LobbyRepository(jdbc), new LookRepository(jdbc), new PlayTickets(TICKET_SECRET, "some-other-login-secret"), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
	}

	@BeforeEach
	void players() {
		host = user("Host");
		anna = user("Anna");
		stranger = user("Stranger");
	}

	/** Host in seat 0 and Anna in seat 1, both with Commander decks and ready; started when asked. */
	private String table(boolean started) {
		String code = inTx(() -> service.create(host, new CreateLobbyRequest("Bridge", "commander", 4))).code();
		inTx(() -> service.join(code, anna));
		inTx(() -> service.seat(code, host, new SeatRequest(commanderDeck(host), true)));
		inTx(() -> service.seat(code, anna, new SeatRequest(commanderDeck(anna), true)));
		if (started) {
			inTx(() -> service.start(code, host, new StartRequest("xmage", "room-7")));
		}
		return code;
	}

	private static Jwt verify(String token) {
		var decoder = NimbusJwtDecoder.withSecretKey(new SecretKeySpec(TICKET_SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"))
				.macAlgorithm(MacAlgorithm.HS256).build();
		return decoder.decode(token);
	}

	// ---- ticket ----

	@Test
	void aSeatedPlayerOfAStartedGameGetsATicketForTheirSeat() {
		String code = table(true);

		Ticket ticket = inTx(() -> service.ticket(code, anna));
		Jwt jwt = verify(ticket.ticket());

		assertThat(jwt.getSubject()).isEqualTo(anna.toString());
		assertThat(jwt.getClaimAsString("lobby")).isEqualTo(code);
		assertThat(((Number) jwt.getClaim("seat")).intValue()).isEqualTo(1);
		assertThat(jwt.getClaimAsString("name")).isEqualTo("Anna");
		assertThat(jwt.getAudience()).containsExactly("eregion-play-bridge");
		assertThat(jwt.getExpiresAt()).isEqualTo(ticket.expiresAt());
	}

	@Test
	void noTicketBeforeTheStartForStrangersOrForAMissingTable() {
		String open = table(false);
		String started = table(true);

		assertThat(status(() -> inTx(() -> service.ticket(open, anna)))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> service.ticket(started, stranger)))).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(status(() -> inTx(() -> service.ticket("Zzzz2345", anna)))).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void withoutATicketSecretAskingForOneIs503() {
		String code = table(true);
		LobbyService off = new LobbyService(new LobbyRepository(jdbc), new LookRepository(jdbc), PlayTickets.off(), new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));

		assertThat(status(() -> inTx(() -> off.ticket(code, anna)))).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
	}

	// ---- what the bridge reads ----

	@Test
	void theBridgeReadsAStartedGameAsNobodyInParticularWithEveryDeck() {
		String code = table(true);

		BridgeLobby game = inTx(() -> service.bridgeLobby(code));

		assertThat(game.lobby().code()).isEqualTo(code);
		assertThat(game.lobby().status()).isEqualTo("started");
		assertThat(game.lobby().game().room()).isEqualTo("room-7");
		assertThat(game.lobby().seats()).extracting(LobbySeat::you).containsExactly(false, false);
		assertThat(game.decks()).extracting(DeckExport::seat).containsExactly(0, 1);
		assertThat(game.decks().get(1).cards()).isNotEmpty();
		assertThat(game.lobby().result()).isNull();
	}

	@Test
	void theBridgeFindsNothingToSetUpBeforeTheStartOrAtAMissingTable() {
		String open = table(false);

		assertThat(status(() -> inTx(() -> service.bridgeLobby(open)))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> service.bridgeLobby("Zzzz2345")))).isEqualTo(HttpStatus.NOT_FOUND);
	}

	// ---- the end of a game ----

	@Test
	void theEndOfAGameClosesTheLobbyAndKeepsTheWinners() {
		String code = table(true);
		int before = inTx(() -> service.get(code, host)).version();

		Lobby finished = inTx(() -> service.finish(code, List.of(1)));

		assertThat(finished.status()).isEqualTo("closed");
		assertThat(finished.result().winners()).containsExactly(1);
		assertThat(finished.result().finishedAt()).isNotNull();
		assertThat(finished.version()).isEqualTo(before + 1);
		assertThat(finished.seats()).extracting(LobbySeat::userId).containsExactly(host, anna);
		Lobby seenByAnna = inTx(() -> service.get(code, anna));
		assertThat(seenByAnna.result().winners()).containsExactly(1);
		assertThat(inTx(() -> service.mine(anna))).extracting(Lobby::code).doesNotContain(code);
		assertThat(status(() -> inTx(() -> service.bridgeLobby(code)))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> service.ticket(code, anna)))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void theBridgeMaySendTheSameResultAgainButNotAnotherOne() {
		String code = table(true);
		Lobby first = inTx(() -> service.finish(code, List.of(0, 1)));

		Lobby again = inTx(() -> service.finish(code, List.of(1, 0)));

		assertThat(again.version()).isEqualTo(first.version());
		assertThat(again.result()).isEqualTo(first.result());
		assertThat(status(() -> inTx(() -> service.finish(code, List.of(0))))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aDrawHasNoWinners() {
		String code = table(true);

		assertThat(inTx(() -> service.finish(code, List.of())).result().winners()).isEmpty();
	}

	@Test
	void aResultMustNameSeatsAtTheTableOfAGameInProgress() {
		String started = table(true);
		String open = table(false);

		assertThat(status(() -> inTx(() -> service.finish(started, List.of(3))))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> inTx(() -> service.finish(open, List.of(0))))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> service.finish("Zzzz2345", List.of(0))))).isEqualTo(HttpStatus.NOT_FOUND);
		inTx(() -> service.leave(open, host));
		// Closed because the host left: no result to record.
		assertThat(status(() -> inTx(() -> service.finish(open, List.of(0))))).isEqualTo(HttpStatus.CONFLICT);
	}

	// ---- the game beginning ----

	@Test
	void theBridgeSaysTheGameBeganAndTheFirstTimeIsKept() {
		String code = table(true);
		assertThat(inTx(() -> service.bridgeLobby(code)).gameBegunAt()).isNull();
		int before = inTx(() -> service.get(code, host)).version();

		inTx(() -> { service.begun(code); return null; });
		java.time.Instant first = inTx(() -> service.bridgeLobby(code)).gameBegunAt();
		inTx(() -> { service.begun(code); return null; });

		assertThat(first).isNotNull();
		assertThat(inTx(() -> service.bridgeLobby(code)).gameBegunAt()).isEqualTo(first);
		assertThat(inTx(() -> service.get(code, host)).version()).isEqualTo(before);
	}

	@Test
	void onlyAGameInProgressCanBegin() {
		String open = table(false);
		String over = table(true);
		inTx(() -> service.finish(over, List.of(0)));

		assertThat(status(() -> inTx(() -> { service.begun(open); return null; }))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> { service.begun(over); return null; }))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> inTx(() -> { service.begun("Zzzz2345"); return null; }))).isEqualTo(HttpStatus.NOT_FOUND);
	}

	// ---- players who leave a game in progress ----

	@Test
	void aPlayerWhoLeftMidGameCanStillBeNamedAWinner() {
		String code = table(true);
		inTx(() -> service.leave(code, anna));

		Lobby finished = inTx(() -> service.finish(code, List.of(1)));

		assertThat(finished.status()).isEqualTo("closed");
		assertThat(finished.result().winners()).containsExactly(1);
	}

	@Test
	void aPlayerWhoLeftMidGameGetsNoTicketAndIsNotInTheGameAnyMore() {
		String code = table(true);
		inTx(() -> service.leave(code, anna));

		assertThat(status(() -> inTx(() -> service.ticket(code, anna)))).isEqualTo(HttpStatus.FORBIDDEN);
		BridgeLobby game = inTx(() -> service.bridgeLobby(code));
		assertThat(game.lobby().seats()).extracting(LobbySeat::userId).containsExactly(host);
		assertThat(game.decks()).extracting(DeckExport::seat).containsExactly(0);
	}

	@Test
	void theHostLeavingMidGameLeavesTheGameToTheOthers() {
		String code = table(true);

		Lobby after = inTx(() -> service.leave(code, host));

		assertThat(after.status()).isEqualTo("started");
		assertThat(status(() -> inTx(() -> service.ticket(code, host)))).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(inTx(() -> service.ticket(code, anna)).ticket()).isNotBlank();
		assertThat(inTx(() -> service.finish(code, List.of(0))).result().winners()).containsExactly(0);
	}

	@Test
	void aSeatThatWasNeverInTheGameIsStillRefused() {
		String code = table(true);
		inTx(() -> service.leave(code, anna));

		assertThat(status(() -> inTx(() -> service.finish(code, List.of(2))))).isEqualTo(HttpStatus.BAD_REQUEST);
	}
}
