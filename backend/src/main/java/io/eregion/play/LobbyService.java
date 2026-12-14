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
import io.eregion.play.LobbyRepository.CommanderRow;
import io.eregion.play.LobbyRepository.LobbyRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.PlayDtos.BridgeLobby;
import io.eregion.play.PlayDtos.Commander;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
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

	public LobbyService(LobbyRepository lobbies, LookRepository looks, PlayTickets tickets) {
		this.lobbies = lobbies;
		this.looks = looks;
		this.tickets = tickets;
	}

	@Transactional
	public Lobby create(UUID userId, CreateLobbyRequest request) {
		String format = LobbyRules.format(request.format());
		int maxSeats = LobbyRules.maxSeats(request.maxSeats());
		lobbies.lockPlayer(userId);
		LobbyRules.checkActive(lobbies.activeCount(userId));
		String name = LobbyRules.name(request.name(), lobbies.displayName(userId).orElse(null));
		for (int attempt = 0; attempt < CODE_TRIES; attempt++) {
			String code = InviteCode.next();
			Optional<UUID> id = lobbies.insert(code, name, format, maxSeats, userId);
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

	/** Chooses the player's deck or says ready. The deck must be the player's own, saved, and playable in the lobby's format. */
	@Transactional
	public Lobby seat(String code, UUID userId, SeatRequest request) {
		LobbyRow lobby = found(code, true);
		LobbyRules.requireOpen(lobby.status());
		LobbyRules.Seat current = LobbyRules.requireSeated(rules(lobbies.seats(lobby.id())), userId);
		UUID deck = request.deckId() != null ? request.deckId() : current.deckId();
		if (request.deckId() != null && !request.deckId().equals(current.deckId())) {
			// Another player's deck, or one in the trash, looks like a missing one.
			LobbyRules.DeckFacts facts = lobbies.deckFacts(deck, userId).filter(f -> !f.trashed()).orElseThrow(() -> ApiException.notFound("Deck"));
			LobbyRules.checkDeck(lobby.format(), facts);
		}
		boolean ready = LobbyRules.readyAfter(current, request.deckId(), request.ready());
		if (ready && !current.ready()) {
			// The deck may have been edited since it was chosen, so it is checked again when the player says ready.
			LobbyRules.checkDeck(lobby.format(), lobbies.deckFacts(deck, userId).orElseThrow(() -> ApiException.notFound("Deck")));
		}
		if (!Objects.equals(deck, current.deckId()) || ready != current.ready()) {
			lobbies.updateSeat(lobby.id(), userId, deck, ready);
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

	/** The host starts the game the engine has set up. Each seat's deck is fixed at the version checked here. */
	@Transactional
	public Lobby start(String code, UUID userId, StartRequest request) {
		LobbyRow lobby = found(code, true);
		List<SeatRow> seats = lobbies.seats(lobby.id());
		LobbyRules.checkStart(lobby.status(), lobby.hostId(), userId, rules(seats));
		Map<Integer, UUID> versionBySeat = new LinkedHashMap<>();
		for (SeatRow seat : seats) {
			Optional<LobbyRules.DeckFacts> facts = lobbies.deckFacts(seat.deckId(), seat.userId());
			LobbyRules.deckProblem(lobby.format(), facts).ifPresent(problem -> {
				throw ApiException.conflict(seat.displayName() + "'s deck " + problem);
			});
			// The version these facts describe, so a save between this check and the pin cannot reach the game unchecked.
			versionBySeat.put(seat.seat(), facts.orElseThrow().versionId());
		}
		lobbies.start(lobby.id(), request.engine().trim(), request.room().trim(), versionBySeat);
		return reread(code, userId);
	}

	/** Every seat's deck as the engine needs it, for the players of a game in progress. */
	@Transactional(readOnly = true)
	public List<DeckExport> decks(String code, UUID userId) {
		LobbyRow lobby = found(code, false);
		List<SeatRow> seats = lobbies.seats(lobby.id());
		LobbyRules.checkExport(lobby.status(), rules(seats), userId);
		return DeckExports.of(seats, lobbies.export(lobby.id()), looks.seatLooks(lobby.id()));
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
		return new BridgeLobby(view(lobby, null), DeckExports.of(lobbies.seats(lobby.id()), lobbies.export(lobby.id()), looks.seatLooks(lobby.id())));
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

	private Lobby reread(String code, UUID userId) {
		return view(lobbies.find(code).orElseThrow(), userId);
	}

	private Lobby view(LobbyRow lobby, UUID viewer) {
		Map<Integer, List<Commander>> commanders = new LinkedHashMap<>();
		for (CommanderRow row : lobbies.commanders(lobby.id())) {
			commanders.computeIfAbsent(row.seat(), seat -> new ArrayList<>()).add(new Commander(row.name(), row.imageArtCrop()));
		}
		Map<Integer, LookRepository.Pair> seatLooks = looks.seatLooks(lobby.id());
		List<LobbySeat> seats = lobbies.seats(lobby.id()).stream()
				.map(seat -> {
					LookRepository.Pair look = seatLooks.getOrDefault(seat.seat(), DeckExports.NO_LOOK);
					return new LobbySeat(seat.seat(), seat.userId(), seat.displayName(), seat.deckId(), seat.deckName(),
							List.copyOf(commanders.getOrDefault(seat.seat(), List.of())), seat.ready(), seat.userId().equals(viewer),
							DeckExports.lookUrl(look.sleeveId()), DeckExports.lookUrl(look.playmatId()));
				})
				.toList();
		Game game = lobby.gameEngine() == null ? null : new Game(lobby.gameEngine(), lobby.gameRoom());
		Result result = lobby.finishedAt() == null ? null : new Result(lobby.winners(), lobby.finishedAt());
		return new Lobby(lobby.code(), lobby.name(), lobby.format(), lobby.maxSeats(), lobby.status(), lobby.hostId(), lobby.createdAt(),
				lobby.startedAt(), lobby.version(), seats, game, result);
	}

	private static List<LobbyRules.Seat> rules(List<SeatRow> seats) {
		return seats.stream().map(SeatRow::rules).toList();
	}
}
