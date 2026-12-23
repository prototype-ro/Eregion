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
import io.eregion.deck.DeckLegality.Line;
import io.eregion.play.LobbyRules.Leave;
import io.eregion.play.LobbyRules.Problem;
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
	void ruleLevelsAreStrictRelaxedOrFreeAndRelaxedWhenLeftOut() {
		assertThat(LobbyRules.ruleLevel(null)).isEqualTo("relaxed");
		assertThat(LobbyRules.ruleLevel(" ")).isEqualTo("relaxed");
		assertThat(LobbyRules.ruleLevel(" FREE ")).isEqualTo("free");
		assertThat(LobbyRules.ruleLevel("strict")).isEqualTo("strict");
		assertThat(status(() -> LobbyRules.ruleLevel("anything goes"))).isEqualTo(HttpStatus.BAD_REQUEST);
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
	void aDeckMustBeThereOutOfTheTrashSavedAndHaveCards() {
		assertThat(LobbyRules.unusable(Optional.of(new DeckFacts(false, VERSION, 1, 100)))).isEmpty();
		assertThat(LobbyRules.unusable(Optional.empty())).get().extracting(Problem::code, Problem::says).containsExactly("gone", "is gone");
		assertThat(LobbyRules.unusable(Optional.of(new DeckFacts(true, VERSION, 1, 100)))).get().extracting(Problem::code).isEqualTo("trashed");
		assertThat(LobbyRules.unusable(Optional.of(new DeckFacts(false, null, 0, 0)))).get().extracting(Problem::code).isEqualTo("unsaved");
		assertThat(LobbyRules.unusable(Optional.of(new DeckFacts(false, VERSION, 0, 0)))).get().extracting(Problem::code).isEqualTo("empty");
		assertThatThrownBy(() -> LobbyRules.checkUsable(new DeckFacts(false, VERSION, 0, 0)))
				.isInstanceOf(ApiException.class).hasMessage("This deck has no cards in its main deck");
		// A deck that only breaks the format's rules may be chosen: its seat says why it cannot be played.
		LobbyRules.checkUsable(new DeckFacts(false, VERSION, 0, 60));
	}

	// ---- the format's rules ----

	private static final Optional<DeckFacts> SAVED = Optional.of(new DeckFacts(false, VERSION, 1, 100));

	private static Line line(String name, String board, int quantity, String typeLine) {
		return new Line(UUID.nameUUIDFromBytes(name.getBytes()), name, board, quantity, "", typeLine, "", "legal");
	}

	/** A commander and this many basic lands. */
	private static List<Line> deck(int lands) {
		return List.of(line("Test Commander", "commander", 1, "Legendary Creature"), line("Forest", "main", lands, "Basic Land"));
	}

	@Test
	void aCommanderTableHoldsADeckToExactlyAHundredCards() {
		assertThat(LobbyRules.problems("commander", SAVED, deck(99))).isEmpty();
		// The deck from the playtest: 129 cards, which the engine refused only after the start.
		assertThat(LobbyRules.problems("commander", SAVED, deck(128)))
				.containsExactly(new Problem("size", 129, 100, List.of(), "29 cards over 100."));
		assertThat(LobbyRules.problems("commander", SAVED, deck(59))).extracting(Problem::code, Problem::count, Problem::limit)
				.containsExactly(org.assertj.core.api.Assertions.tuple("size", 60, 100));
	}

	@Test
	void aCommanderTableNeedsACommanderAndEverythingElseTheDeckPageChecks() {
		List<Line> noCommander = List.of(line("Forest", "main", 100, "Basic Land"));
		assertThat(LobbyRules.problems("commander", SAVED, noCommander)).extracting(Problem::code).containsExactly("no_commander");

		List<Line> banned = List.of(line("Test Commander", "commander", 1, "Legendary Creature"), line("Forest", "main", 97, "Basic Land"),
				line("Twin", "main", 2, "Instant"),
				new Line(UUID.randomUUID(), "Outlaw", "main", 1, "", "Sorcery", "", "banned"));
		assertThat(LobbyRules.problems("commander", SAVED, banned)).extracting(Problem::code, Problem::count, Problem::cards).containsExactly(
				org.assertj.core.api.Assertions.tuple("size", 101, List.of()),
				org.assertj.core.api.Assertions.tuple("copies", 1, List.of("Twin")),
				org.assertj.core.api.Assertions.tuple("banned", 1, List.of("Outlaw")));
	}

	@Test
	void aFreeformTableTakesAnyDeckWithCards() {
		assertThat(LobbyRules.problems("freeform", SAVED, deck(128))).isEmpty();
		assertThat(LobbyRules.problems("freeform", Optional.of(new DeckFacts(false, VERSION, 0, 60)), List.of())).isEmpty();
		assertThat(LobbyRules.problems("freeform", Optional.of(new DeckFacts(true, VERSION, 1, 100)), List.of())).extracting(Problem::code).containsExactly("trashed");
		assertThat(LobbyRules.judged("freeform", SAVED)).isFalse();
		assertThat(LobbyRules.judged("commander", SAVED)).isTrue();
		assertThat(LobbyRules.judged("commander", Optional.empty())).as("a deck that cannot be used is not read").isFalse();
	}

	@Test
	void aDeckThatCannotBeUsedIsNotHeldToTheFormatAsWell() {
		assertThat(LobbyRules.problems("commander", Optional.of(new DeckFacts(true, VERSION, 1, 100)), deck(128))).extracting(Problem::code).containsExactly("trashed");
	}

	@Test
	void nobodyIsReadyWithADeckTheTableCannotPlay() {
		LobbyRules.checkPlayable(List.of());
		assertThatThrownBy(() -> LobbyRules.checkPlayable(LobbyRules.problems("commander", SAVED, deck(128))))
				.isInstanceOf(ApiException.class).hasMessage("This deck is not legal in Commander: 29 cards over 100");
		assertThat(status(() -> LobbyRules.checkPlayable(LobbyRules.problems("commander", SAVED, deck(128))))).isEqualTo(HttpStatus.BAD_REQUEST);
		assertThatThrownBy(() -> LobbyRules.checkPlayable(LobbyRules.problems("commander", SAVED, List.of(line("Forest", "main", 98, "Basic Land")))))
				.hasMessage("This deck is not legal in Commander: 2 cards short of 100. No commander chosen");
	}

	@Test
	void theStartNamesEverySeatWhoseDeckCannotBePlayed() {
		Seat hostSeat = seat(0, HOST, "Host", DECK, true);
		Seat annaSeat = seat(1, ANNA, "Anna", OTHER_DECK, true);
		Seat bertSeat = seat(2, BERT, "Bert", DECK, false);
		java.util.Map<Seat, List<Problem>> problems = new java.util.LinkedHashMap<>();
		problems.put(hostSeat, List.of());
		LobbyRules.checkDecks(problems);

		problems.put(annaSeat, LobbyRules.problems("commander", SAVED, deck(128)));
		problems.put(bertSeat, LobbyRules.problems("commander", Optional.of(new DeckFacts(true, VERSION, 1, 100)), List.of()));
		assertThatThrownBy(() -> LobbyRules.checkDecks(problems)).isInstanceOf(ApiException.class)
				.hasMessage("Anna's deck is not legal in Commander: 29 cards over 100. Bert's deck is in the trash");
		assertThat(status(() -> LobbyRules.checkDecks(problems))).isEqualTo(HttpStatus.CONFLICT);
	}

	@Test
	void theStartChecksTheHostAndTheSeatsBeforeAnyDeckAndReadinessAfter() {
		assertThat(status(() -> LobbyRules.checkMayStart("open", HOST, ANNA, table(false)))).isEqualTo(HttpStatus.FORBIDDEN);
		LobbyRules.checkMayStart("open", HOST, HOST, table(false));
		assertThatThrownBy(() -> LobbyRules.checkAllReady(table(false))).hasMessage("Waiting for Anna to be ready");
		LobbyRules.checkAllReady(table(true));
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
