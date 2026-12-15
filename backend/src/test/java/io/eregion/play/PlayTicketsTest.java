package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import io.eregion.common.ApiException;
import io.eregion.play.PlayDtos.Ticket;

/** Tickets to the play bridge: what they say, what signs them, and what happens without a secret. */
class PlayTicketsTest {

	private static final String SECRET = "a-ticket-secret-that-is-long-enough-1234567890";
	private static final String LOGIN = "the-login-secret-which-is-something-else-entirely";

	/** How the bridge checks a ticket: the shared secret, HS256, and nothing else. */
	private static Jwt verify(String token, String secret) {
		var decoder = NimbusJwtDecoder.withSecretKey(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"))
				.macAlgorithm(MacAlgorithm.HS256).build();
		decoder.setJwtValidator(jwt -> org.springframework.security.oauth2.core.OAuth2TokenValidatorResult.success());
		return decoder.decode(token);
	}

	@Test
	void aTicketNamesThePlayerTheirSeatAndTheTableForOneMinute() {
		UUID user = UUID.randomUUID();
		Instant now = Instant.parse("2026-12-14T20:00:00Z");

		Ticket ticket = new PlayTickets(SECRET, LOGIN).issue(user, "AbCd2345", 3, "Elrond", now);
		Jwt jwt = verify(ticket.ticket(), SECRET);

		assertThat(jwt.getSubject()).isEqualTo(user.toString());
		assertThat(jwt.getClaimAsString("lobby")).isEqualTo("AbCd2345");
		assertThat(((Number) jwt.getClaim("seat")).intValue()).isEqualTo(3);
		assertThat(jwt.getClaimAsString("name")).isEqualTo("Elrond");
		assertThat(jwt.getAudience()).isEqualTo(List.of(PlayTickets.AUDIENCE));
		assertThat(jwt.getIssuedAt()).isEqualTo(now);
		assertThat(jwt.getExpiresAt()).isEqualTo(now.plus(Duration.ofSeconds(60))).isEqualTo(ticket.expiresAt());
		assertThat(jwt.getId()).isNotBlank();
		assertThat(jwt.getHeaders()).containsEntry("alg", "HS256");
	}

	@Test
	void everyTicketHasItsOwnId() {
		PlayTickets tickets = new PlayTickets(SECRET, LOGIN);
		Instant now = Instant.now();
		UUID user = UUID.randomUUID();

		String first = verify(tickets.issue(user, "AbCd2345", 0, "A", now).ticket(), SECRET).getId();
		String second = verify(tickets.issue(user, "AbCd2345", 0, "A", now).ticket(), SECRET).getId();

		assertThat(first).isNotEqualTo(second);
	}

	@Test
	void anotherSecretCannotCheckIt() {
		Ticket ticket = new PlayTickets(SECRET, LOGIN).issue(UUID.randomUUID(), "AbCd2345", 0, "A", Instant.now());

		assertThatThrownBy(() -> verify(ticket.ticket(), LOGIN)).isInstanceOf(JwtException.class);
	}

	@Test
	void withoutASecretTicketsAreOffAndSaySo() {
		PlayTickets off = new PlayTickets("", LOGIN);

		assertThat(off.configured()).isFalse();
		assertThat(PlayTickets.off().configured()).isFalse();
		ApiException refused = org.assertj.core.api.Assertions.catchThrowableOfType(ApiException.class, off::requireConfigured);
		assertThat(refused.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
		assertThat(refused.getMessage()).contains("EREGION_PLAY_TICKET_SECRET");
	}

	@Test
	void aShortSecretOrTheLoginSecretStopsTheServerFromStarting() {
		assertThatThrownBy(() -> new PlayTickets("too-short", LOGIN)).isInstanceOf(IllegalStateException.class).hasMessageContaining("32 bytes");
		assertThatThrownBy(() -> new PlayTickets(LOGIN, LOGIN)).isInstanceOf(IllegalStateException.class).hasMessageContaining("login secret");
	}
}
