package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.play.PlayDtos.Ticket;
import io.eregion.support.PostgresTest;

/** Social, the site's part: a spectator's pass, and the rematch lobby the bridge asks for. Against a real database. */
class SocialServiceTest extends PostgresTest {

	static final String SECRET = "social-test-ticket-secret-0123456789-abcdef";

	static LobbyService lobbies;
	static SocialService social;

	@BeforeAll
	static void wireSocial() {
		LobbyServiceTest.wire();
		PlayTickets tickets = new PlayTickets(SECRET, "a-different-login-secret");
		LobbyRepository repo = new LobbyRepository(jdbc);
		lobbies = new LobbyService(repo, new LookRepository(jdbc), tickets,
				new io.eregion.deck.DeckRepository(jdbc, new org.springframework.jdbc.core.JdbcTemplate(dataSource)));
		social = new SocialService(repo, tickets);
	}

	static <T> T inTx(java.util.function.Supplier<T> work) {
		return LobbyServiceTest.inTx(work);
	}

	record Table(String code, UUID host, UUID anna) {
	}

	Table startedTable() {
		UUID host = LobbyServiceTest.user("Host");
		UUID anna = LobbyServiceTest.user("Anna");
		String code = inTx(() -> lobbies.create(host, new CreateLobbyRequest("Friday", "commander", 4))).code();
		inTx(() -> lobbies.join(code, anna));
		inTx(() -> lobbies.seat(code, host, new SeatRequest(LobbyServiceTest.commanderDeck(host), true)));
		inTx(() -> lobbies.seat(code, anna, new SeatRequest(LobbyServiceTest.commanderDeck(anna), true)));
		inTx(() -> lobbies.start(code, host, new StartRequest("xmage", code)));
		return new Table(code, host, anna);
	}

	static String claims(Ticket ticket) {
		return new String(Base64.getUrlDecoder().decode(ticket.ticket().split("\\.")[1]), StandardCharsets.UTF_8);
	}

	@Test
	void anyoneSignedInWithTheCodeMayWatchAGameInProgress() {
		Table table = startedTable();
		UUID stranger = LobbyServiceTest.user("Watcher");
		Ticket ticket = inTx(() -> social.watchTicket(table.code(), stranger));
		String claims = claims(ticket);
		assertThat(claims).contains("\"watch\":true").contains("\"seat\":-1").contains("\"name\":\"Watcher\"").contains(table.code());
	}

	@Test
	void thereIsNothingToWatchBeforeTheStartOrUnderAWrongCode() {
		UUID host = LobbyServiceTest.user("Host");
		UUID stranger = LobbyServiceTest.user("Watcher");
		String code = inTx(() -> lobbies.create(host, new CreateLobbyRequest("Friday", "commander", 4))).code();
		assertThat(LobbyServiceTest.status(() -> inTx(() -> social.watchTicket(code, stranger)))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(LobbyServiceTest.status(() -> inTx(() -> social.watchTicket("ZZZZZZZZ", stranger)))).isEqualTo(HttpStatus.NOT_FOUND);
	}

	@Test
	void aRematchIsANewStartedLobbyWithTheSameSeatsAndDecks() {
		Table table = startedTable();
		inTx(() -> lobbies.finish(table.code(), List.of(1)));
		String next = inTx(() -> social.rematch(table.code()));
		assertThat(next).isNotEqualTo(table.code());

		Lobby again = inTx(() -> lobbies.get(next, table.host()));
		Lobby before = inTx(() -> lobbies.get(table.code(), table.host()));
		assertThat(again.status()).isEqualTo("started");
		assertThat(again.game()).isEqualTo(new PlayDtos.Game("xmage", next));
		assertThat(again.seats()).extracting(seat -> seat.displayName()).containsExactlyElementsOf(before.seats().stream().map(seat -> seat.displayName()).toList());
		assertThat(again.name()).isEqualTo(before.name());
		// the same pinned deck versions, so the same cards
		LobbyRepository repo = new LobbyRepository(jdbc);
		UUID oldId = repo.find(table.code()).orElseThrow().id();
		UUID newId = repo.find(next).orElseThrow().id();
		assertThat(repo.seats(newId)).extracting(LobbyRepository.SeatRow::deckVersionId)
				.containsExactlyElementsOf(repo.seats(oldId).stream().map(LobbyRepository.SeatRow::deckVersionId).toList());
		// both players may join the new game
		assertThat(inTx(() -> lobbies.ticket(next, table.anna())).ticket()).isNotBlank();
		// asked again (a retry), the same lobby
		assertThat(inTx(() -> social.rematch(table.code()))).isEqualTo(next);
	}

	@Test
	void aRematchHasNotBegunYet() {
		Table table = startedTable();
		inTx(() -> { lobbies.begun(table.code()); return null; });
		inTx(() -> lobbies.finish(table.code(), List.of(1)));
		String next = inTx(() -> social.rematch(table.code()));

		assertThat(inTx(() -> lobbies.bridgeLobby(next)).gameBegunAt()).isNull();
	}

	@Test
	void aRematchKeepsTheRuleLevelOfTheGameBefore() {
		for (String level : List.of("free", "strict", "relaxed")) {
			UUID host = LobbyServiceTest.user("Host");
			UUID anna = LobbyServiceTest.user("Anna");
			String code = inTx(() -> lobbies.create(host, new CreateLobbyRequest("Friday", "commander", 4, level))).code();
			inTx(() -> lobbies.join(code, anna));
			inTx(() -> lobbies.seat(code, host, new SeatRequest(LobbyServiceTest.commanderDeck(host), true)));
			inTx(() -> lobbies.seat(code, anna, new SeatRequest(LobbyServiceTest.commanderDeck(anna), true)));
			inTx(() -> lobbies.start(code, host, new StartRequest("xmage", code)));
			inTx(() -> lobbies.finish(code, List.of(0)));
			String next = inTx(() -> social.rematch(code));
			assertThat(inTx(() -> lobbies.get(next, host)).ruleLevel()).as(level).isEqualTo(level);
		}
	}

	@Test
	void aLobbyThatNeverPlayedHasNoRematch() {
		UUID host = LobbyServiceTest.user("Host");
		String code = inTx(() -> lobbies.create(host, new CreateLobbyRequest("Friday", "commander", 4))).code();
		assertThat(LobbyServiceTest.status(() -> inTx(() -> social.rematch(code)))).isEqualTo(HttpStatus.CONFLICT);
	}
}
