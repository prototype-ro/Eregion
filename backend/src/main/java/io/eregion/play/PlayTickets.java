package io.eregion.play;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.stereotype.Service;

import com.nimbusds.jose.jwk.source.ImmutableSecret;

import io.eregion.common.ApiException;
import io.eregion.config.JwtProperties;
import io.eregion.play.PlayDtos.Ticket;

/**
 * Tickets to the play bridge. A seated player of a game in progress gets one before opening the bridge's WebSocket; the
 * bridge checks it on its own with the shared EREGION_PLAY_TICKET_SECRET, without calling back. The secret is never the
 * login secret: a bridge holding it can sign tickets, and must not be able to sign logins. Without a secret the
 * feature is off and asking for a ticket answers 503.
 */
@Service
public class PlayTickets {

	public static final String AUDIENCE = "eregion-play-bridge";
	static final Duration TTL = Duration.ofSeconds(60);
	static final int MIN_SECRET_BYTES = 32;

	/** Null when no secret is set. */
	private final JwtEncoder encoder;

	@Autowired
	public PlayTickets(@Value("${eregion.play.ticket-secret:}") String secret, JwtProperties login) {
		this(secret, login.secret());
	}

	public PlayTickets(String secret, String loginSecret) {
		if (secret == null || secret.isBlank()) {
			this.encoder = null;
			return;
		}
		byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
		if (bytes.length < MIN_SECRET_BYTES) {
			throw new IllegalStateException("EREGION_PLAY_TICKET_SECRET must be at least " + MIN_SECRET_BYTES + " bytes, for example the output of: openssl rand -base64 48");
		}
		if (secret.equals(loginSecret)) {
			throw new IllegalStateException("EREGION_PLAY_TICKET_SECRET must not be the login secret (EREGION_JWT_SECRET): the play bridge holds it");
		}
		this.encoder = new NimbusJwtEncoder(new ImmutableSecret<>(new SecretKeySpec(bytes, "HmacSHA256")));
	}

	/** Off: asking for a ticket answers 503. */
	public static PlayTickets off() {
		return new PlayTickets((String) null, (String) null);
	}

	public boolean configured() {
		return encoder != null;
	}

	void requireConfigured() {
		if (encoder == null) {
			throw ApiException.unavailable("Games cannot be joined on this server yet: it has no ticket secret for the play bridge (EREGION_PLAY_TICKET_SECRET)");
		}
	}

	Ticket issue(UUID userId, String lobbyCode, int seat, String displayName, Instant now) {
		requireConfigured();
		// A token's times are whole seconds; expiresAt in the answer says the same instant as the ticket's exp.
		Instant issued = now.truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
		Instant expires = issued.plus(TTL);
		JwtClaimsSet claims = JwtClaimsSet.builder()
				.issuer("eregion")
				// An id per ticket, so the bridge can refuse one used twice if it keeps them for their minute.
				.id(UUID.randomUUID().toString())
				.subject(userId.toString())
				.audience(List.of(AUDIENCE))
				.issuedAt(issued)
				.expiresAt(expires)
				.claim("lobby", lobbyCode)
				.claim("seat", seat)
				.claim("name", displayName)
				.build();
		String token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
		return new Ticket(token, expires);
	}

	/**
	 * Social: a spectator's pass to a game in progress. Seat -1 and watch: true; the bridge shows that browser the public
	 * state only (no hand, no face-down card, no prompt).
	 */
	Ticket issueWatch(UUID userId, String lobbyCode, String displayName, Instant now) {
		requireConfigured();
		Instant issued = now.truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
		Instant expires = issued.plus(TTL);
		JwtClaimsSet claims = JwtClaimsSet.builder()
				.issuer("eregion")
				.id(UUID.randomUUID().toString())
				.subject(userId.toString())
				.audience(List.of(AUDIENCE))
				.issuedAt(issued)
				.expiresAt(expires)
				.claim("lobby", lobbyCode)
				.claim("seat", -1)
				.claim("watch", true)
				.claim("name", displayName)
				.build();
		String token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
		return new Ticket(token, expires);
	}
}
