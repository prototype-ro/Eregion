package io.eregion.play;

import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.auth.CurrentUser;
import io.eregion.play.PlayDtos.CreateLobbyRequest;
import io.eregion.play.PlayDtos.DeckExport;
import io.eregion.play.PlayDtos.KickRequest;
import io.eregion.play.PlayDtos.Lobby;
import io.eregion.play.PlayDtos.RulesRequest;
import io.eregion.play.PlayDtos.SeatRequest;
import io.eregion.play.PlayDtos.StartRequest;
import io.eregion.play.PlayDtos.Ticket;
import io.eregion.ratelimit.RateLimits;
import jakarta.validation.Valid;

/**
 * Eregion Play lobbies (docs/play/lobby-api.md). Signed-in players only. Every change answers with the lobby as it now is.
 * The browser polls the lobby about every two seconds while it is open, so reads are not rate limited; codes that lead
 * nowhere are.
 */
@RestController
@RequestMapping("/api/play/lobbies")
public class LobbyController {

	private final LobbyService service;
	private final RateLimits limits;
	private final BridgeAddresses bridge;

	public LobbyController(LobbyService service, RateLimits limits, BridgeAddresses bridge) {
		this.service = service;
		this.limits = limits;
		this.bridge = bridge;
	}

	/** The caller becomes the host and takes seat 0. */
	@PostMapping
	@ResponseStatus(HttpStatus.CREATED)
	public Lobby create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody CreateLobbyRequest request) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return service.create(user, request);
	}

	/** The caller's lobbies that are open or playing. */
	@GetMapping
	public List<Lobby> mine(@AuthenticationPrincipal Jwt jwt) {
		return service.mine(CurrentUser.id(jwt));
	}

	@GetMapping("/{code}")
	public Lobby get(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		return counted(user, () -> service.get(code, user));
	}

	@PostMapping("/{code}/join")
	public Lobby join(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.join(code, user));
	}

	@PostMapping("/{code}/leave")
	public Lobby leave(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.leave(code, user));
	}

	@PutMapping("/{code}/seat")
	public Lobby seat(@AuthenticationPrincipal Jwt jwt, @PathVariable String code, @RequestBody SeatRequest request) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.seat(code, user, request));
	}

	/** The host sets how far players may act by hand: strict, relaxed or free. Open lobbies only. */
	@PutMapping("/{code}/rules")
	public Lobby rules(@AuthenticationPrincipal Jwt jwt, @PathVariable String code, @Valid @RequestBody RulesRequest request) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.rules(code, user, request.ruleLevel()));
	}

	@PostMapping("/{code}/kick")
	public Lobby kick(@AuthenticationPrincipal Jwt jwt, @PathVariable String code, @Valid @RequestBody KickRequest request) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.kick(code, user, request.userId()));
	}

	@PostMapping("/{code}/start")
	public Lobby start(@AuthenticationPrincipal Jwt jwt, @PathVariable String code, @Valid @RequestBody StartRequest request) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		return counted(user, () -> service.start(code, user, request));
	}

	/**
	 * A pass to the play bridge, good for a minute, for a player seated at a game in progress, with the bridge's address
	 * as it last announced it (see BridgeAddresses). 503 when tickets are not set up.
	 */
	@PostMapping("/{code}/ticket")
	public Ticket ticket(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		Ticket ticket = counted(user, () -> service.ticket(code, user));
		return ticket.with(bridge.current());
	}

	/** The caller's own deck as the game plays it: only once the game has started, only for its players, never another seat's. */
	@GetMapping("/{code}/decks")
	public List<DeckExport> decks(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		return counted(user, () -> service.decks(code, user));
	}

	/** Counts a code that leads nowhere against the player. Done here, after the service's transaction has ended. */
	private <T> T counted(UUID user, Supplier<T> work) {
		try {
			return work.get();
		}
		catch (LobbyService.UnknownLobby ex) {
			limits.playCodeMiss(user);
			throw ex;
		}
	}
}
