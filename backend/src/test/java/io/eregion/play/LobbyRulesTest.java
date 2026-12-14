package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import io.eregion.common.ApiException;
import io.eregion.play.LobbyRules.DeckFacts;
import io.eregion.play.LobbyRules.Leave;
import io.eregion.play.LobbyRules.Seat;

/** The lobby's rules on their own: seats, the host, ready, starting, the deck export and idle lobbies. */
class LobbyRulesTest {

	private static final UUID HOST = UUID.randomUUID();
	private static final UUID ANNA = UUID.randomUUID();
	private static final UUID BERT = UUID.randomUUID();
	private static final UUID STRANGER = UUID.randomUUID();
	private static final UUID DECK = UUID.randomUUID();
	private static final UUID OTHER_DECK = UUID.randomUUID();
	private static final UUID VERSION = UUID.randomUUID();

	private static Seat seat(int number, UUID user, String name, UUID deck, boolean ready) {
		return new Seat(number, user, name, deck, ready);
	}

	private static List<Seat> table(boolean annaReady) {
		return List.of(seat(0, HOST, "Host", DECK, true), seat(1, ANNA, "Anna", OTHER_DECK, annaReady));
	}

	private static HttpStatus status(ThrowingCallable call) {
		return catchThrowableOfType(ApiException.class, call).status();
	}

	// ---- seat limits ----

	@Test
	void aTableHasTwoToEightSeats() {
		assertThat(LobbyRules.maxSeats(2)).isEqualTo(2);
		assertThat(LobbyRules.maxSeats(8)).isEqualTo(8);
		assertThat(status(() -> LobbyRules.maxSeats(1))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LobbyRules.maxSeats(9))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void aNewPlayerTakesTheLowestFreeSeat() {
		assertThat(LobbyRules.freeSeat(4, List.of(0, 2))).isEqualTo(OptionalInt.of(1));
		assertThat(LobbyRules.freeSeat(4, List.of(0, 1, 2))).isEqualTo(OptionalInt.of(3));
		assertThat(LobbyRules.freeSeat(2, List.of(0, 1))).isEmpty();
	}

	@Test
	void joiningAFullTableIsAConflict() {
		assertThatThrownBy(() -> LobbyRules.join("open", 2, table(false), BERT, false))
				.isInstanceOf(ApiException.class).hasMessageContaining("full");
		assertThat(status(() -> LobbyRules.join("open", 2, table(false), BERT, false))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void joiningAStartedOrClosedTableIsAConflict() {
		assertThatThrownBy(() -> LobbyRules.join("started", 4, table(true), BERT, false)).hasMessageContaining("started");
		assertThat(status(() -> LobbyRules.join("started", 4, table(true), BERT, false))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> LobbyRules.join("closed", 4, table(true), BERT, false))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void joiningTwiceKeepsTheSeatEvenWhenFullOrStarted() {
		assertThat(LobbyRules.join("open", 2, table(false), ANNA, false)).isEmpty();
		assertThat(LobbyRules.join("started", 2, table(true), ANNA, false)).isEmpty();
		assertThat(LobbyRules.join("open", 4, table(false), BERT, false)).isEqualTo(OptionalInt.of(2));
	}

	@Test
	void aRemovedPlayerCannotComeBack() {
		assertThat(status(() -> LobbyRules.join("open", 4, table(false), BERT, true))).isEqualTo(HttpStatus.FORBIDDEN);
	}

	@Test
	void nobodyIsAtMoreThanTenTablesAtOnce() {
		LobbyRules.checkActive(LobbyRules.MAX_ACTIVE - 1);
		assertThat(status(() -> LobbyRules.checkActive(LobbyRules.MAX_ACTIVE))).isEqualTo(HttpStatus.CONFLICT);
	}

	// ---- host-only actions ----

	@Test
	void onlyTheHostStartsTheGame() {
		assertThat(status(() -> LobbyRules.checkStart("open", HOST, ANNA, table(true)))).isEqualTo(HttpStatus.FORBIDDEN);
		LobbyRules.checkStart("open", HOST, HOST, table(true));
	}

	@Test
	void onlyTheHostRemovesPlayersAndNeverThemselves() {
		assertThat(status(() -> LobbyRules.checkKick("open", HOST, ANNA, HOST, table(false)))).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(status(() -> LobbyRules.checkKick("open", HOST, HOST, HOST, table(false)))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LobbyRules.checkKick("open", HOST, HOST, STRANGER, table(false)))).isEqualTo(HttpStatus.NOT_FOUND);
		assertThat(status(() -> LobbyRules.checkKick("started", HOST, HOST, ANNA, table(true)))).isEqualTo(HttpStatus.CONFLICT);
		LobbyRules.checkKick("open", HOST, HOST, ANNA, table(false));
	}

	@Test
	void theHostLeavingClosesTheLobbyAnyoneElseFreesTheirSeat() {
		assertThat(LobbyRules.leave("open", HOST, table(false), HOST)).isEqualTo(Leave.CLOSE);
		// Once the game runs the others play on: the host only loses their seat.
		assertThat(LobbyRules.leave("started", HOST, table(true), HOST)).isEqualTo(Leave.FREE_SEAT);
		assertThat(LobbyRules.leave("open", HOST, table(false), ANNA)).isEqualTo(Leave.FREE_SEAT);
		assertThat(LobbyRules.leave("open", HOST, table(false), STRANGER)).isEqualTo(Leave.NOTHING);
		assertThat(LobbyRules.leave("closed", HOST, table(false), HOST)).isEqualTo(Leave.NOTHING);
	}

	// ---- ready ----

	@Test
	void choosingAnotherDeckClearsReady() {
		Seat ready = seat(1, ANNA, "Anna", DECK, true);
		assertThat(LobbyRules.readyAfter(ready, OTHER_DECK, null)).isFalse();
	}

	@Test
	void choosingTheSameDeckAgainKeepsReady() {
		Seat ready = seat(1, ANNA, "Anna", DECK, true);
		assertThat(LobbyRules.readyAfter(ready, DECK, null)).isTrue();
		assertThat(LobbyRules.readyAfter(ready, null, null)).isTrue();
	}

	@Test
	void aNewDeckWithReadyInTheSameRequestIsReady() {
		Seat ready = seat(1, ANNA, "Anna", DECK, true);
		assertThat(LobbyRules.readyAfter(ready, OTHER_DECK, true)).isTrue();
		assertThat(LobbyRules.readyAfter(ready, null, false)).isFalse();
	}

	@Test
	void nobodyIsReadyWithoutADeck() {
		Seat empty = seat(1, ANNA, "Anna", null, false);
		assertThat(status(() -> LobbyRules.readyAfter(empty, null, true))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(LobbyRules.readyAfter(empty, DECK, true)).isTrue();
	}

	// ---- starting ----

	@Test
	void aGameNeedsTwoPlayers() {
		List<Seat> alone = List.of(seat(0, HOST, "Host", DECK, true));
		assertThatThrownBy(() -> LobbyRules.checkStart("open", HOST, HOST, alone)).hasMessageContaining("at least 2 players");
		assertThat(status(() -> LobbyRules.checkStart("open", HOST, HOST, alone))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aGameWaitsForEveryoneToBeReady() {
		assertThatThrownBy(() -> LobbyRules.checkStart("open", HOST, HOST, table(false)))
				.isInstanceOf(ApiException.class).hasMessage("Waiting for Anna to be ready");
		List<Seat> noDeck = List.of(seat(0, HOST, "Host", DECK, true), seat(1, ANNA, "Anna", null, true));
		assertThatThrownBy(() -> LobbyRules.checkStart("open", HOST, HOST, noDeck)).hasMessageContaining("Anna");
	}

	@Test
	void aGameStartsOnce() {
		assertThat(status(() -> LobbyRules.checkStart("started", HOST, HOST, table(true)))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> LobbyRules.checkStart("closed", HOST, HOST, table(true)))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void aDeckMustBeSavedHaveCardsAndForCommanderACommander() {
		DeckFacts good = new DeckFacts(false, VERSION, 1, 100);
		assertThat(LobbyRules.deckProblem("commander", Optional.of(good))).isEmpty();
		assertThat(LobbyRules.deckProblem("commander", Optional.empty())).contains("is gone");
		assertThat(LobbyRules.deckProblem("commander", Optional.of(new DeckFacts(true, VERSION, 1, 100)))).contains("is in the trash");
		assertThat(LobbyRules.deckProblem("commander", Optional.of(new DeckFacts(false, null, 0, 0)))).contains("has no saved version yet");
		assertThat(LobbyRules.deckProblem("freeform", Optional.of(new DeckFacts(false, VERSION, 0, 0)))).contains("has no cards in its main deck");
		assertThat(LobbyRules.deckProblem("commander", Optional.of(new DeckFacts(false, VERSION, 0, 60)))).get().asString().contains("no commander");
		assertThat(LobbyRules.deckProblem("freeform", Optional.of(new DeckFacts(false, VERSION, 0, 60)))).isEmpty();
		assertThatThrownBy(() -> LobbyRules.checkDeck("commander", new DeckFacts(false, VERSION, 0, 60)))
				.isInstanceOf(ApiException.class).hasMessageStartingWith("This deck has no commander");
	}

	// ---- the deck export ----

	@Test
	void decksAreForThePlayersOfAGameInProgress() {
		assertThat(status(() -> LobbyRules.checkExport("started", table(true), STRANGER))).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(status(() -> LobbyRules.checkExport("open", table(true), ANNA))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> LobbyRules.checkExport("closed", table(true), ANNA))).isEqualTo(HttpStatus.CONFLICT);
		LobbyRules.checkExport("started", table(true), ANNA);
	}

	// ---- idle lobbies ----

	@Test
	void aLobbyClosesAfterItsIdleTime() {
		Instant now = Instant.parse("2026-12-14T12:00:00Z");
		assertThat(LobbyRules.idleCutoff(now, Duration.ofHours(12))).isEqualTo(Instant.parse("2026-12-14T00:00:00Z"));
		assertThatThrownBy(() -> LobbyRules.idleCutoff(now, Duration.ZERO)).isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	void theCloserAsksForLobbiesIdleSinceTheCutoff() {
		Instant[] asked = new Instant[1];
		LobbyRepository fake = new LobbyRepository(null) {
			@Override
			public int closeIdle(Instant cutoff) {
				asked[0] = cutoff;
				return 3;
			}
		};
		LobbyCloser closer = new LobbyCloser(fake, null, 12);
		assertThat(closer.closeIdle(Instant.parse("2026-12-14T12:00:00Z"))).isEqualTo(3);
		assertThat(asked[0]).isEqualTo(Instant.parse("2026-12-14T00:00:00Z"));
	}

	// ---- names and formats ----

	@Test
	void aBlankNameIsNamedForTheHost() {
		assertThat(LobbyRules.name("   ", "Elrond")).isEqualTo("Elrond's table");
		assertThat(LobbyRules.name("  Friday   night  ", "Elrond")).isEqualTo("Friday night");
		assertThat(LobbyRules.name("x".repeat(80), "Elrond")).hasSize(LobbyRules.MAX_NAME);
	}

	@Test
	void theFormatIsCommanderOrFreeform() {
		assertThat(LobbyRules.format(" Commander ")).isEqualTo("commander");
		assertThat(LobbyRules.format("freeform")).isEqualTo("freeform");
		assertThat(status(() -> LobbyRules.format("standard"))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LobbyRules.format(null))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	// ---- tickets and the end of a game ----

	@Test
	void aTicketIsForAPlayerSeatedAtAGameInProgress() {
		assertThat(LobbyRules.ticketSeat(LobbyRules.STARTED, table(true), ANNA).seat()).isEqualTo(1);
		assertThat(status(() -> LobbyRules.ticketSeat(LobbyRules.STARTED, table(true), STRANGER))).isEqualTo(HttpStatus.FORBIDDEN);
		assertThat(status(() -> LobbyRules.ticketSeat(LobbyRules.OPEN, table(true), ANNA))).isEqualTo(HttpStatus.CONFLICT);
		assertThat(status(() -> LobbyRules.ticketSeat(LobbyRules.CLOSED, table(true), ANNA))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void theWinnersAreSeatsAtTheTableEachOnceAndNoneIsADraw() {
		assertThat(LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(1))).isEqualTo(LobbyRules.Finish.RECORD);
		assertThat(LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(1, 0))).isEqualTo(LobbyRules.Finish.RECORD);
		assertThat(LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of())).isEqualTo(LobbyRules.Finish.RECORD);
		assertThat(status(() -> LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(1, 1)))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(5)))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), null))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void onlyAGameInProgressCanEnd() {
		assertThat(status(() -> LobbyRules.finish(LobbyRules.OPEN, null, List.of(0, 1), List.of(0)))).isEqualTo(HttpStatus.CONFLICT);
		// Closed without a result: the host left or it sat idle.
		assertThat(status(() -> LobbyRules.finish(LobbyRules.CLOSED, null, List.of(0, 1), List.of(0)))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void theWinnersAreCheckedAgainstTheSeatsTheGameStartedWith() {
		// Seat 1 left after the start: still a seat of this game. Seat 2 never was.
		assertThat(LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(1))).isEqualTo(LobbyRules.Finish.RECORD);
		assertThatThrownBy(() -> LobbyRules.finish(LobbyRules.STARTED, null, List.of(0, 1), List.of(2))).hasMessage("Seat 2 was not in this game");
	}

	@Test
	void theSameResultAgainIsHarmlessAndADifferentOneIsRefused() {
		assertThat(LobbyRules.finish(LobbyRules.CLOSED, List.of(0, 1), List.of(), List.of(1, 0))).isEqualTo(LobbyRules.Finish.ALREADY_RECORDED);
		assertThat(LobbyRules.finish(LobbyRules.CLOSED, List.of(), List.of(), List.of())).isEqualTo(LobbyRules.Finish.ALREADY_RECORDED);
		assertThat(status(() -> LobbyRules.finish(LobbyRules.CLOSED, List.of(0), List.of(), List.of(1)))).isEqualTo(HttpStatus.CONFLICT);
	}

	// ---- sleeves and playmats: what a change asks for ----

	private static final UUID SLEEVE = UUID.randomUUID();
	private static final UUID PLAYMAT = UUID.randomUUID();
	private static final LookRepository.Pair BOTH = new LookRepository.Pair(SLEEVE, PLAYMAT);

	private static java.util.Map<String, Object> body(Object... pairs) {
		java.util.Map<String, Object> body = new java.util.HashMap<>();
		for (int i = 0; i < pairs.length; i += 2) {
			body.put((String) pairs[i], pairs[i + 1]);
		}
		return body;
	}

	@Test
	void aFieldLeftOutStaysNullClearsAnIdSets() {
		UUID other = UUID.randomUUID();

		assertThat(LookService.apply(BOTH, body())).isEqualTo(BOTH);
		assertThat(LookService.apply(BOTH, body("sleeveId", null))).isEqualTo(new LookRepository.Pair(null, PLAYMAT));
		assertThat(LookService.apply(BOTH, body("playmatId", other.toString()))).isEqualTo(new LookRepository.Pair(SLEEVE, other));
		assertThat(LookService.apply(BOTH, body("sleeveId", null, "playmatId", null))).isEqualTo(new LookRepository.Pair(null, null));
	}

	@Test
	void anythingElseInTheBodyIsRefused() {
		assertThat(status(() -> LookService.apply(BOTH, body("sleeve", SLEEVE.toString())))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LookService.apply(BOTH, body("sleeveId", "not-an-id")))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LookService.apply(BOTH, body("sleeveId", 12)))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LookService.apply(BOTH, null))).isEqualTo(HttpStatus.BAD_REQUEST);
	}

	@Test
	void aLookIsASleeveOrAPlaymatAndGoesOnlyWhereItsKindGoes() {
		assertThat(LookService.kind(" sleeve ")).isEqualTo("sleeve");
		assertThat(LookService.kind("playmat")).isEqualTo("playmat");
		assertThat(status(() -> LookService.kind("deckbox"))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThat(status(() -> LookService.kind(null))).isEqualTo(HttpStatus.BAD_REQUEST);
		LookService.checkKind("sleeve", "sleeve");
		assertThatThrownBy(() -> LookService.checkKind("sleeve", "playmat")).hasMessage("That image is a playmat, not a sleeve");
	}
}
