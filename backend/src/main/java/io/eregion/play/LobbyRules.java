package io.eregion.play;

import java.time.Duration;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import io.eregion.common.ApiException;

/**
 * What may happen in a lobby, apart from the database: who may join, who may act, when ready resets, what a game needs
 * before it starts and when an idle lobby closes. The service loads the lobby, asks these rules, then writes.
 */
final class LobbyRules {

	static final int MIN_SEATS = 2;
	static final int MAX_SEATS = 8;
	static final int MAX_NAME = 60;
	/** Lobbies one player may be in at once, open or playing. Far above what a person uses; it keeps a script from piling them up. */
	static final int MAX_ACTIVE = 10;

	static final String OPEN = "open";
	static final String STARTED = "started";
	static final String CLOSED = "closed";

	static final String COMMANDER = "commander";
	private static final Set<String> FORMATS = Set.of(COMMANDER, "freeform");

	/** What the rules need to know about a seat. */
	record Seat(int seat, UUID userId, String displayName, UUID deckId, boolean ready) {
	}

	/** What the rules need to know about a deck a player brings: its latest version's commanders and cards. */
	/** versionId is the deck's latest version, the one these facts describe; null when it has none. */
	record DeckFacts(boolean trashed, UUID versionId, int commanders, int cards) {
		boolean saved() {
			return versionId != null;
		}
	}

	/** What leaving does. */
	enum Leave {
		/** The host left: the lobby closes for everyone. */
		CLOSE,
		/** A player left: their seat is free for someone else. */
		FREE_SEAT,
		/** Not seated, or the lobby is already closed. */
		NOTHING
	}

	private LobbyRules() {
	}

	static String format(String raw) {
		String format = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT);
		if (!FORMATS.contains(format)) {
			throw ApiException.badRequest("format must be commander or freeform");
		}
		return format;
	}

	static int maxSeats(int seats) {
		if (seats < MIN_SEATS || seats > MAX_SEATS) {
			throw ApiException.badRequest("A table has " + MIN_SEATS + " to " + MAX_SEATS + " seats");
		}
		return seats;
	}

	/** Trimmed and single-spaced; a blank name becomes "{host}'s table". */
	static String name(String raw, String hostName) {
		String cleaned = raw == null ? "" : raw.trim().replaceAll("\\s+", " ");
		if (cleaned.isEmpty()) {
			cleaned = (hostName == null || hostName.isBlank() ? "A" : hostName.trim()) + "'s table";
		}
		return cleaned.length() > MAX_NAME ? cleaned.substring(0, MAX_NAME).trim() : cleaned;
	}

	static void checkActive(int active) {
		if (active >= MAX_ACTIVE) {
			throw ApiException.conflict("You are at " + MAX_ACTIVE + " tables already. Leave one before you open or join another");
		}
	}

	/** The lowest seat nobody holds, or empty when every seat is taken. */
	static OptionalInt freeSeat(int maxSeats, Collection<Integer> taken) {
		for (int seat = 0; seat < maxSeats; seat++) {
			if (!taken.contains(seat)) {
				return OptionalInt.of(seat);
			}
		}
		return OptionalInt.empty();
	}

	/** The seat a joining player takes, or empty when they are seated already (joining twice changes nothing). */
	static OptionalInt join(String status, int maxSeats, List<Seat> seats, UUID userId, boolean kicked) {
		if (seated(seats, userId).isPresent()) {
			return OptionalInt.empty();
		}
		if (kicked) {
			throw ApiException.forbidden("The host removed you from this table");
		}
		requireOpen(status);
		OptionalInt seat = freeSeat(maxSeats, seats.stream().map(Seat::seat).toList());
		if (seat.isEmpty()) {
			throw ApiException.conflict("This table is full");
		}
		return seat;
	}

	/** Seats change only before the game starts. */
	static void requireOpen(String status) {
		if (STARTED.equals(status)) {
			throw ApiException.conflict("This game has already started");
		}
		if (!OPEN.equals(status)) {
			throw ApiException.conflict("This table is closed");
		}
	}

	static void requireHost(UUID hostId, UUID userId, String action) {
		if (!hostId.equals(userId)) {
			throw ApiException.forbidden("Only the host can " + action);
		}
	}

	static Optional<Seat> seated(List<Seat> seats, UUID userId) {
		return seats.stream().filter(seat -> seat.userId().equals(userId)).findFirst();
	}

	static Seat requireSeated(List<Seat> seats, UUID userId) {
		return seated(seats, userId).orElseThrow(() -> ApiException.forbidden("Join this table first"));
	}

	/**
	 * The ready flag after a seat change. A different deck clears it, so the table sees the player confirm again, unless
	 * the same request says ready itself. Nobody can be ready without a deck.
	 */
	static boolean readyAfter(Seat current, UUID newDeckId, Boolean ready) {
		UUID deck = newDeckId != null ? newDeckId : current.deckId();
		boolean deckChanged = newDeckId != null && !newDeckId.equals(current.deckId());
		boolean result = ready != null ? ready : !deckChanged && current.ready();
		if (result && deck == null) {
			throw ApiException.badRequest("Choose a deck before you say ready");
		}
		return result;
	}

	/** Why this deck cannot be played at this table, as the end of a sentence that starts with the deck, or empty when it can. */
	static Optional<String> deckProblem(String format, Optional<DeckFacts> deck) {
		if (deck.isEmpty()) {
			return Optional.of("is gone");
		}
		DeckFacts facts = deck.get();
		if (facts.trashed()) {
			return Optional.of("is in the trash");
		}
		if (!facts.saved()) {
			return Optional.of("has no saved version yet");
		}
		if (facts.cards() == 0) {
			return Optional.of("has no cards in its main deck");
		}
		if (COMMANDER.equals(format) && facts.commanders() == 0) {
			return Optional.of("has no commander, and a Commander table needs one");
		}
		return Optional.empty();
	}

	/** For a player choosing or readying their own deck. */
	static void checkDeck(String format, DeckFacts deck) {
		deckProblem(format, Optional.of(deck)).ifPresent(problem -> {
			throw ApiException.badRequest("This deck " + problem);
		});
	}

	/** Host only, before the start, two players or more, everyone ready with a deck. The decks themselves are checked apart. */
	static void checkStart(String status, UUID hostId, UUID userId, List<Seat> seats) {
		requireHost(hostId, userId, "start the game");
		requireOpen(status);
		if (seats.size() < MIN_SEATS) {
			throw ApiException.conflict("A game needs at least " + MIN_SEATS + " players");
		}
		List<Seat> waiting = seats.stream().filter(seat -> !seat.ready() || seat.deckId() == null).toList();
		if (!waiting.isEmpty()) {
			throw ApiException.conflict("Waiting for " + waiting.stream().map(Seat::displayName).collect(Collectors.joining(", ")) + " to be ready");
		}
	}

	static void checkKick(String status, UUID hostId, UUID userId, UUID target, List<Seat> seats) {
		requireHost(hostId, userId, "remove players");
		requireOpen(status);
		if (target.equals(userId)) {
			throw ApiException.badRequest("Leave the table instead");
		}
		if (seated(seats, target).isEmpty()) {
			throw ApiException.notFound("Player at this table");
		}
	}

	static Leave leave(String status, UUID hostId, List<Seat> seats, UUID userId) {
		if (CLOSED.equals(status)) {
			return Leave.NOTHING;
		}
		// Before the start the host leaving ends the table. Once the game runs, the others play on, so the host only
		// loses their seat, like anyone else.
		if (hostId.equals(userId) && OPEN.equals(status)) {
			return Leave.CLOSE;
		}
		return seated(seats, userId).isPresent() ? Leave.FREE_SEAT : Leave.NOTHING;
	}

	/** The decks are for the players at a game in progress, and nobody else. */
	static void checkExport(String status, List<Seat> seats, UUID userId) {
		if (seated(seats, userId).isEmpty()) {
			throw ApiException.forbidden("Only players at this table can see its decks");
		}
		requireStarted(status);
	}

	/** A ticket to the game is for a player seated at a game in progress. Returns that player's seat. */
	static Seat ticketSeat(String status, List<Seat> seats, UUID userId) {
		Seat seat = seated(seats, userId).orElseThrow(() -> ApiException.forbidden("Only players at this table can join its game"));
		requireStarted(status);
		return seat;
	}

	static void requireStarted(String status) {
		if (OPEN.equals(status)) {
			throw ApiException.conflict("The game has not started yet");
		}
		if (!STARTED.equals(status)) {
			throw ApiException.conflict("This table is closed");
		}
	}

	/** What a report that the game is over does. */
	enum Finish {
		/** Close the lobby and keep the winners. */
		RECORD,
		/** The same result came before (the bridge sent it again): nothing to do. */
		ALREADY_RECORDED
	}

	/**
	 * The bridge reports the end of a game in progress. Winners are seat numbers the game started with (a player who has
	 * left since may still have won), each once; none is a draw. The same report again is harmless, so the bridge can
	 * retry; a different one after the first is refused.
	 */
	static Finish finish(String status, List<Integer> recorded, Collection<Integer> gameSeats, List<Integer> winners) {
		if (winners == null) {
			throw ApiException.badRequest("winners is required: the seat numbers that won, or none for a draw");
		}
		List<Integer> sorted = winners.stream().sorted().toList();
		if (CLOSED.equals(status) && recorded != null) {
			if (recorded.stream().sorted().toList().equals(sorted)) {
				return Finish.ALREADY_RECORDED;
			}
			throw ApiException.conflict("This game's result is already recorded");
		}
		requireStarted(status);
		if (sorted.stream().distinct().count() != sorted.size()) {
			throw ApiException.badRequest("A seat appears twice among the winners");
		}
		Set<Integer> played = Set.copyOf(gameSeats);
		for (Integer winner : sorted) {
			if (!played.contains(winner)) {
				throw ApiException.badRequest("Seat " + winner + " was not in this game");
			}
		}
		return Finish.RECORD;
	}

	/**
	 * A lobby, open or playing, whose last change is older than this moment is closed. Playing ones too: a game never
	 * runs that long, and a lobby left open for good would keep its players' custom art shared for good.
	 */
	static Instant idleCutoff(Instant now, Duration idleFor) {
		if (idleFor.isNegative() || idleFor.isZero()) {
			throw new IllegalArgumentException("A lobby must be idle for some time before it closes");
		}
		return now.minus(idleFor);
	}
}
