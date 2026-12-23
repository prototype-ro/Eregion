package io.eregion.play;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import io.eregion.common.ApiException;
import io.eregion.deck.DeckLegality;
import io.eregion.deck.DeckRepository;
import io.eregion.play.LobbyRepository.CommanderRow;
import io.eregion.play.LobbyRepository.LobbyRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.PlayDtos.BridgeLobby;
import io.eregion.play.PlayDtos.Commander;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.DeckProblem;
import io.eregion.play.PlayDtos.Game;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.LobbySeat;
import io.eregion.play.PlayDtos.Result;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.play.PlayDtos.Ticket;

/**
 * Lobbies for Eregion Play: a host opens one, players join by its invite code and take a seat with one of their decks,
 * and the host starts the game once everyone is ready. Every change locks the lobby's row, so two requests cannot both
 * take the last seat, and moves its version on, so a polling browser knows to redraw.
 */
@Service
public class LobbyService {

	private static final int CODE_TRIES = 5;

	/**
	 * A code that leads to no lobby. The controller counts these against the player, outside the transaction (which
	 * rolls back), so nobody can try codes until one opens a stranger's lobby.
	 */
	static final class UnknownLobby extends ApiException {

		UnknownLobby() {
			super(org.springframework.http.HttpStatus.NOT_FOUND, "Lobby not found");
		}
	}

	private final LobbyRepository lobbies;
	private final LookRepository looks;
	private final PlayTickets tickets;
	private final DeckRepository deckCards;

	public LobbyService(LobbyRepository lobbies, LookRepository looks, PlayTickets tickets, DeckRepository decks) {
		this.lobbies = lobbies;
		this.looks = looks;
		this.tickets = tickets;
		this.deckCards = decks;
	}

	@Transactional
	public Lobby create(UUID userId, CreateLobbyRequest request) {
		String format = LobbyRules.format(request.format());
		int maxSeats = LobbyRules.maxSeats(request.maxSeats());
		String ruleLevel = LobbyRules.ruleLevel(request.ruleLevel());
		lobbies.lockPlayer(userId);
		LobbyRules.checkActive(lobbies.activeCount(userId));
		String name = LobbyRules.name(request.name(), lobbies.displayName(userId).orElse(null));
		for (int attempt = 0; attempt < CODE_TRIES; attempt++) {
			String code = InviteCode.next();
			Optional<UUID> id = lobbies.insert(code, name, format, maxSeats, userId, ruleLevel);
			if (id.isPresent()) {
				lobbies.insertSeat(id.get(), 0, userId);
				return view(lobbies.find(code).orElseThrow(), userId);
			}
		}
		throw new IllegalStateException("No free invite code after " + CODE_TRIES + " tries");
	}

	/** The lobbies the player sits in that are open or playing, so a reload or a second device finds its way back. */
	@Transactional(readOnly = true)
	public List<Lobby> mine(UUID userId) {
		return lobbies.activeFor(userId).stream().map(row -> view(row, userId)).toList();
	}

	/** Anyone signed in who has the code may look. */
	@Transactional(readOnly = true)
	public Lobby get(String code, UUID userId) {
		return view(found(code, false), userId);
	}

	@Transactional
	public Lobby join(String code, UUID userId) {
		LobbyRow lobby = found(code, true);
		List<LobbyRules.Seat> seats = rules(lobbies.seats(lobby.id()));
		OptionalInt seat = LobbyRules.join(lobby.status(), lobby.maxSeats(), seats, userId, lobbies.kicked(lobby.id(), userId));
		if (seat.isPresent()) {
			lobbies.lockPlayer(userId);
			LobbyRules.checkActive(lobbies.activeCount(userId));
			lobbies.insertSeat(lobby.id(), seat.getAsInt(), userId);
			lobbies.touch(lobby.id());
		}
		return reread(code, userId);
	}

	/** Before the start the host leaving closes the lobby for everyone; anyone else, and the host once the game runs, frees their seat. */
	@Transactional
	public Lobby leave(String code, UUID userId) {
		LobbyRow lobby = found(code, true);
		switch (LobbyRules.leave(lobby.status(), lobby.hostId(), rules(lobbies.seats(lobby.id())), userId)) {
			case CLOSE -> lobbies.close(lobby.id());
			case FREE_SEAT -> {
				lobbies.deleteSeat(lobby.id(), userId);
				lobbies.touch(lobby.id());
			}
			case NOTHING -> {
			}
		}
		return reread(code, userId);
	}

	/**
	 * Chooses the player's deck or says ready. The deck must be the player's own, saved and not empty. One that breaks the
	 * format's rules may still be chosen, and the seat then says why it cannot be played; ready is refused until it can.
	 */
	@Transactional
	public Lobby seat(String code, UUID userId, SeatRequest request) {
		LobbyRow lobby = found(code, true);
		LobbyRules.requireOpen(lobby.status());
		LobbyRules.Seat current = LobbyRules.requireSeated(rules(lobbies.seats(lobby.id())), userId);
		UUID deck = request.deckId() != null ? request.deckId() : current.deckId();
		if (request.deckId() != null && !request.deckId().equals(current.deckId())) {
			// Another player's deck, or one in the trash, looks like a missing one.
			LobbyRules.DeckFacts facts = lobbies.deckFacts(deck, userId).filter(f -> !f.trashed()).orElseThrow(() -> ApiException.notFound("Deck"));
			LobbyRules.checkUsable(facts);
		}
		boolean ready = LobbyRules.readyAfter(current, request.deckId(), request.ready());
		if (ready && !current.ready()) {
			// The deck may have been edited since it was chosen, so it is checked again when the player says ready.
			LobbyRules.DeckFacts facts = lobbies.deckFacts(deck, userId).orElseThrow(() -> ApiException.notFound("Deck"));
			LobbyRules.checkPlayable(problems(lobby.format(), Optional.of(facts)));
		}
		if (!Objects.equals(deck, current.deckId()) || ready != current.ready()) {
			lobbies.updateSeat(lobby.id(), userId, deck, ready);
			lobbies.touch(lobby.id());
		}
		return reread(code, userId);
	}

	/** The host sets how far players may act by hand (strict, relaxed or free) before the start. */
	@Transactional
	public Lobby rules(String code, UUID userId, String ruleLevel) {
		LobbyRow lobby = found(code, true);
		LobbyRules.checkRules(lobby.status(), lobby.hostId(), userId);
		String level = LobbyRules.ruleLevel(ruleLevel);
		if (!level.equals(lobby.ruleLevel())) {
			lobbies.setRuleLevel(lobby.id(), level);
			lobbies.touch(lobby.id());
		}
		return reread(code, userId);
	}

	/** The host removes a player, who cannot join this lobby again. */
	@Transactional
	public Lobby kick(String code, UUID userId, UUID target) {
		LobbyRow lobby = found(code, true);
		LobbyRules.checkKick(lobby.status(), lobby.hostId(), userId, target, rules(lobbies.seats(lobby.id())));
		lobbies.deleteSeat(lobby.id(), target);
		lobbies.kick(lobby.id(), target);
		lobbies.touch(lobby.id());
		return reread(code, userId);
	}

	/**
	 * The host starts the game the engine has set up. Every chosen deck is held to the format once more, since it may
	 * have been edited after its player said ready, and each seat's deck is fixed at the version checked here.
	 */
	@Transactional
	public Lobby start(String code, UUID userId, StartRequest request) {
		LobbyRow lobby = found(code, true);
		List<SeatRow> seats = lobbies.seats(lobby.id());
		LobbyRules.checkMayStart(lobby.status(), lobby.hostId(), userId, rules(seats));
		Map<Integer, UUID> versionBySeat = new LinkedHashMap<>();
		Map<LobbyRules.Seat, List<LobbyRules.Problem>> problems = new LinkedHashMap<>();
		for (SeatRow seat : seats) {
			if (seat.deckId() == null) {
				continue;
			}
			Optional<LobbyRules.DeckFacts> facts = lobbies.deckFacts(seat.deckId(), seat.userId());
			// The cards are read from the version these facts describe, and that version is the one fixed below, so a
			// save between this check and the pin cannot reach the game unchecked.
			problems.put(seat.rules(), problems(lobby.format(), facts));
			facts.ifPresent(found -> versionBySeat.put(seat.seat(), found.versionId()));
		}
		// A deck that cannot be played is named before anyone is waited for: its player cannot say ready until it is fixed.
		LobbyRules.checkDecks(problems);
		LobbyRules.checkAllReady(rules(seats));
		lobbies.start(lobby.id(), request.engine().trim(), request.room().trim(), versionBySeat);
		return reread(code, userId);
	}

	/**
	 * The caller's own deck as the engine plays it, for a player of a game in progress: a list of one, or none when the
	 * seat plays without a deck. Never a tablemate's: their cards are hidden until played, and only the bridge reads
	 * every seat (bridgeLobby).
	 */
	@Transactional(readOnly = true)
	public List<DeckExport> decks(String code, UUID userId) {
		LobbyRow lobby = found(code, false);
		List<SeatRow> seats = lobbies.seats(lobby.id());
		LobbyRules.checkExport(lobby.status(), rules(seats), userId);
		List<SeatRow> own = seats.stream().filter(seat -> seat.userId().equals(userId)).toList();
		return DeckExports.of(own, lobbies.export(lobby.id()), looks.seatLooks(lobby.id()));
	}

	/** A pass to the play bridge for a player seated at a game in progress, good for a minute. */
	@Transactional(readOnly = true)
	public Ticket ticket(String code, UUID userId) {
		tickets.requireConfigured();
		LobbyRow lobby = found(code, false);
		LobbyRules.Seat seat = LobbyRules.ticketSeat(lobby.status(), rules(lobbies.seats(lobby.id())), userId);
		return tickets.issue(userId, lobby.code(), seat.seat(), seat.displayName(), Instant.now());
	}

	// ---- for the play bridge ----

	/** A game in progress as the bridge sets it up: the lobby, seen by nobody in particular, and every seat's deck. */
	@Transactional(readOnly = true)
	public BridgeLobby bridgeLobby(String code) {
		LobbyRow lobby = found(code, false);
		LobbyRules.requireStarted(lobby.status());
		return new BridgeLobby(view(lobby, null), DeckExports.of(lobbies.seats(lobby.id()), lobbies.export(lobby.id()), looks.seatLooks(lobby.id())),
				lobbies.gameBegunAt(lobby.id()));
	}

	/** The bridge reports that the game has begun. The same report twice keeps the first time. */
	@Transactional
	public void begun(String code) {
		LobbyRow lobby = found(code, true);
		LobbyRules.requireStarted(lobby.status());
		lobbies.markBegun(lobby.id());
	}

	/** The bridge reports the end of the game: the lobby closes and keeps the winners. The same report twice is harmless. */
	@Transactional
	public Lobby finish(String code, List<Integer> winners) {
		LobbyRow lobby = found(code, true);
		if (LobbyRules.finish(lobby.status(), lobby.winners(), lobbies.gameSeats(lobby.id()), winners) == LobbyRules.Finish.RECORD) {
			lobbies.finish(lobby.id(), winners);
		}
		return view(lobbies.find(code).orElseThrow(), null);
	}

	// ---- internals ----

	/** The lobby behind a code, locked until the transaction ends when lock is true. */
	private LobbyRow found(String code, boolean lock) {
		Optional<LobbyRow> lobby = InviteCode.wellFormed(code) ? (lock ? lobbies.lock(code) : lobbies.find(code)) : Optional.empty();
		return lobby.orElseThrow(UnknownLobby::new);
	}

	/** What keeps one deck from this format's table, reading its cards only when the format has rules for them. */
	private List<LobbyRules.Problem> problems(String format, Optional<LobbyRules.DeckFacts> facts) {
		List<DeckLegality.Line> lines = List.of();
		if (LobbyRules.judged(format, facts)) {
			UUID version = facts.get().versionId();
			lines = deckCards.legalityLines(List.of(version)).getOrDefault(version, List.of());
		}
		return LobbyRules.problems(format, facts, lines);
	}

	/**
	 * Every seated deck's problems by seat number, for an open lobby: two queries however many seats. Seats without a
	 * deck are left out. After the start there is nothing to say: the decks are the versions the start checked.
	 */
	private Map<Integer, List<LobbyRules.Problem>> seatProblems(LobbyRow lobby, List<SeatRow> seats) {
		if (!LobbyRules.OPEN.equals(lobby.status()) || seats.stream().allMatch(seat -> seat.deckId() == null)) {
			return Map.of();
		}
		Map<Integer, LobbyRules.DeckFacts> facts = lobbies.seatDeckFacts(lobby.id());
		List<UUID> versions = facts.values().stream()
				.filter(found -> LobbyRules.judged(lobby.format(), Optional.of(found)))
				.map(LobbyRules.DeckFacts::versionId)
				.distinct()
				.toList();
		Map<UUID, List<DeckLegality.Line>> lines = deckCards.legalityLines(versions);
		Map<Integer, List<LobbyRules.Problem>> result = new LinkedHashMap<>();
		for (SeatRow seat : seats) {
			if (seat.deckId() != null) {
				Optional<LobbyRules.DeckFacts> found = Optional.ofNullable(facts.get(seat.seat()));
				List<DeckLegality.Line> cards = found.map(f -> lines.getOrDefault(f.versionId(), List.of())).orElse(List.of());
				result.put(seat.seat(), LobbyRules.problems(lobby.format(), found, cards));
			}
		}
		return result;
	}

	private static DeckProblem dto(LobbyRules.Problem problem) {
		return new DeckProblem(problem.code(), problem.count(), problem.limit(), problem.cards().stream().limit(DeckProblem.MAX_NAMED).toList());
	}

	private Lobby reread(String code, UUID userId) {
		return view(lobbies.find(code).orElseThrow(), userId);
	}

	private Lobby view(LobbyRow lobby, UUID viewer) {
		Map<Integer, List<Commander>> commanders = new LinkedHashMap<>();
		for (CommanderRow row : lobbies.commanders(lobby.id())) {
			commanders.computeIfAbsent(row.seat(), seat -> new ArrayList<>()).add(new Commander(row.name(), row.imageArtCrop()));
		}
		Map<Integer, LookRepository.Pair> seatLooks = looks.seatLooks(lobby.id());
		List<SeatRow> seated = lobbies.seats(lobby.id());
		Map<Integer, List<LobbyRules.Problem>> problems = seatProblems(lobby, seated);
		List<LobbySeat> seats = seated.stream()
				.map(seat -> {
					LookRepository.Pair look = seatLooks.getOrDefault(seat.seat(), DeckExports.NO_LOOK);
					List<DeckProblem> deckProblems = problems.getOrDefault(seat.seat(), List.of()).stream().map(LobbyService::dto).toList();
					return new LobbySeat(seat.seat(), seat.userId(), seat.displayName(), seat.deckId(), seat.deckName(),
							List.copyOf(commanders.getOrDefault(seat.seat(), List.of())), seat.ready(), seat.userId().equals(viewer),
							DeckExports.lookUrl(look.sleeveId()), DeckExports.lookUrl(look.playmatId()),
							seat.deckId() == null ? null : deckProblems.isEmpty(), deckProblems);
				})
				.toList();
		Game game = lobby.gameEngine() == null ? null : new Game(lobby.gameEngine(), lobby.gameRoom());
		Result result = lobby.finishedAt() == null ? null : new Result(lobby.winners(), lobby.finishedAt());
		return new Lobby(lobby.code(), lobby.name(), lobby.format(), lobby.maxSeats(), lobby.status(), lobby.hostId(), lobby.createdAt(),
				lobby.startedAt(), lobby.version(), seats, game, result,
				lobby.ruleLevel() == null ? LobbyRules.STRICT : lobby.ruleLevel());
	}

	private static List<LobbyRules.Seat> rules(List<SeatRow> seats) {
		return seats.stream().map(SeatRow::rules).toList();
	}
}
