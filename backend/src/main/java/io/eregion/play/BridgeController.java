package io.eregion.play;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import io.eregion.play.PlayDtos.BridgeLobby;
import io.eregion.play.PlayDtos.FinishRequest;
import io.eregion.play.PlayDtos.Lobby;
import jakarta.validation.Valid;

/**
 * For the play bridge only, a server of ours, never a browser. It is let in by its shared secret
 * (X-Eregion-Bridge-Secret, see io.eregion.config.BridgeOnlyFilter); without it these paths answer 404.
 */
@RestController
@RequestMapping("/api/play/bridge/lobbies")
public class BridgeController {

	private final LobbyService service;

	public BridgeController(LobbyService service) {
		this.service = service;
	}

	/** A game in progress: the lobby (you is false on every seat) and every seat's deck. 409 before the start or once closed. */
	@GetMapping("/{code}")
	public BridgeLobby lobby(@PathVariable String code) {
		return service.bridgeLobby(code);
	}

	/** The match started on the bridge: kept, so that a restarted bridge does not deal this lobby a second game. */
	@PostMapping("/{code}/begun")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void begun(@PathVariable String code) {
		service.begun(code);
	}

	/** The game is over: closes the lobby and keeps the winning seats. Sending the same result again is harmless. */
	@PostMapping("/{code}/finished")
	public Lobby finished(@PathVariable String code, @Valid @RequestBody FinishRequest request) {
		return service.finish(code, request.winners());
	}
}
