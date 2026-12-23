package io.eregion.play;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import io.eregion.common.ApiException;
import io.eregion.play.LobbyRepository.LobbyRow;
import io.eregion.play.LobbyRepository.SeatRow;
import io.eregion.play.PlayDtos.Ticket;

/**
 * The social side of Eregion Play that needs the site (docs/play/protocol.md, "Social channel"): a spectator's pass to
 * a game in progress, and the rematch the bridge asks for once every player of a finished game agreed to one.
 * Kept apart from LobbyService so the lobby rules stay as they are.
 */
@Service
public class SocialService {

	static final int CODE_TRIES = 8;

	private final LobbyRepository lobbies;
	private final PlayTickets tickets;
	/** Rematches already made, old code to new: the bridge may ask twice (a retry after a lost answer). */
	private final Map<String, String> made = new ConcurrentHashMap<>();

	public SocialService(LobbyRepository lobbies, PlayTickets tickets) {
		this.lobbies = lobbies;
		this.tickets = tickets;
	}

	/**
	 * A pass to watch a game in progress, for anyone signed in who has the code (as anyone with it may look at the
	 * lobby). The watcher sees public information only; the bridge makes sure of that.
	 */
	@Transactional(readOnly = true)
	public Ticket watchTicket(String code, UUID userId) {
		tickets.requireConfigured();
		LobbyRow lobby = found(code, false);
		LobbyRules.requireStarted(lobby.status());
		String name = lobbies.displayName(userId).orElse("Spectator");
		return tickets.issueWatch(userId, lobby.code(), name, Instant.now());
	}

	/**
	 * A new lobby with the same name, format, host, seats and decks (each at the version the finished game played),
	 * every seat ready and the game started at once. Returns its code. The finished game may still be closing (its
	 * result is reported on its own), so a started lobby is taken as well as a closed one; an open lobby never had a game.
	 */
	@Transactional
	public String rematch(String code) {
		LobbyRow old = found(code, true);
		String already = made.get(old.code());
		if (already != null) {
			return already;
		}
		if (LobbyRules.OPEN.equals(old.status())) {
			throw ApiException.conflict("This table has not played a game yet");
		}
		List<SeatRow> seats = lobbies.seats(old.id());
		if (seats.size() < 2) {
			throw ApiException.conflict("A rematch needs two or more players");
		}
		Map<Integer, UUID> versions = new LinkedHashMap<>();
		for (SeatRow seat : seats) {
			if (seat.deckId() == null || seat.deckVersionId() == null) {
				throw ApiException.conflict("A seat has no deck to play again");
			}
			versions.put(seat.seat(), seat.deckVersionId());
		}
		for (int attempt = 0; attempt < CODE_TRIES; attempt++) {
			String next = InviteCode.next();
			// The rematch plays by the same rule level as the game before it (strict for a lobby older than the column).
			String ruleLevel = old.ruleLevel() == null ? LobbyRules.STRICT : old.ruleLevel();
			Optional<UUID> id = lobbies.insert(next, old.name(), old.format(), old.maxSeats(), old.hostId(), ruleLevel);
			if (id.isEmpty()) {
				continue;
			}
			for (SeatRow seat : seats) {
				lobbies.insertSeat(id.get(), seat.seat(), seat.userId());
				lobbies.updateSeat(id.get(), seat.userId(), seat.deckId(), true);
			}
			String engine = old.gameEngine() == null || old.gameEngine().isBlank() ? "xmage" : old.gameEngine();
			lobbies.start(id.get(), engine, next, versions);
			made.put(old.code(), next);
			return next;
		}
		throw new IllegalStateException("No free invite code after " + CODE_TRIES + " tries");
	}

	private LobbyRow found(String code, boolean lock) {
		Optional<LobbyRow> lobby = InviteCode.wellFormed(code) ? (lock ? lobbies.lock(code) : lobbies.find(code)) : Optional.empty();
		return lobby.orElseThrow(LobbyService.UnknownLobby::new);
	}
}
