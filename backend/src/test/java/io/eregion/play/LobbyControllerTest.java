package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

import io.eregion.common.TooManyRequestsException;
import io.eregion.ratelimit.RateLimitProperties;
import io.eregion.ratelimit.RateLimits;

/** Codes that lead nowhere count against the player, so codes cannot be tried until one opens a stranger's lobby. */
class LobbyControllerTest {

	private static Jwt jwtFor(UUID userId) {
		return Jwt.withTokenValue("test-token").header("alg", "none").claim("sub", userId.toString())
				.issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(3600)).build();
	}

	@Test
	void codesThatLeadNowhereRunOutAfterTheLimit() {
		// Two misses a minute. A malformed code never reaches the database, so no repository is needed.
		RateLimits limits = new RateLimits(new RateLimitProperties(
				true, false, "", 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 2));
		LobbyController controller = new LobbyController(new LobbyService(new LobbyRepository(null), new LookRepository(null), PlayTickets.off()), limits);
		Jwt player = jwtFor(UUID.randomUUID());

		assertThatThrownBy(() -> controller.get(player, "nope")).isInstanceOf(LobbyService.UnknownLobby.class).hasMessage("Lobby not found");
		assertThatThrownBy(() -> controller.decks(player, "nope0000")).isInstanceOf(LobbyService.UnknownLobby.class);
		assertThatThrownBy(() -> controller.get(player, "nope")).isInstanceOf(TooManyRequestsException.class);
		assertThatThrownBy(() -> controller.get(jwtFor(UUID.randomUUID()), "nope")).as("another player has their own count")
				.isInstanceOf(LobbyService.UnknownLobby.class);
	}
}
