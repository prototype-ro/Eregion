package io.eregion.play;

import java.util.Map;
import java.util.UUID;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.auth.CurrentUser;
import io.eregion.play.PlayDtos.Ticket;
import io.eregion.ratelimit.RateLimits;

/**
 * Social, the site's part (docs/play/protocol.md, "Social channel"; docs/play/lobby-api.md):
 * <ul>
 * <li>POST /api/play/lobbies/{code}/watch: a spectator's pass to a game in progress, for anyone signed in with the code;</li>
 * <li>POST /api/play/bridge/lobbies/{code}/rematch: for the play bridge only (BridgeOnlyFilter), once every player of a
 * finished game agreed: a new started lobby with the same seats and decks, answered as {"code": "..."}.</li>
 * </ul>
 */
@RestController
public class SocialController {

	private final SocialService service;
	private final RateLimits limits;
	private final BridgeAddresses bridge;

	public SocialController(SocialService service, RateLimits limits, BridgeAddresses bridge) {
		this.service = service;
		this.limits = limits;
		this.bridge = bridge;
	}

	@PostMapping("/api/play/lobbies/{code}/watch")
	public Ticket watch(@AuthenticationPrincipal Jwt jwt, @PathVariable String code) {
		UUID user = CurrentUser.id(jwt);
		limits.play(user);
		try {
			return service.watchTicket(code, user).with(bridge.current());
		}
		catch (LobbyService.UnknownLobby ex) {
			limits.playCodeMiss(user);
			throw ex;
		}
	}

	@PostMapping("/api/play/bridge/lobbies/{code}/rematch")
	public Map<String, String> rematch(@PathVariable String code) {
		return Map.of("code", service.rematch(code));
	}
}
