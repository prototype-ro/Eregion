package io.eregion.play;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;

import io.eregion.common.ApiException;
import io.eregion.play.PlayDtos.BridgeAddress;
import io.eregion.play.PlayDtos.Ticket;
import io.eregion.ratelimit.RateLimitProperties;
import io.eregion.ratelimit.RateLimits;
import io.eregion.support.PostgresTest;

/** The bridge says where browsers reach it; tickets carry that address while it is fresh. */
class BridgeAddressesTest extends PostgresTest {

	/** A clock the test moves by hand. */
	static final class HandClock extends Clock {
		Instant now = Instant.parse("2026-12-15T12:00:00Z");

		@Override
		public java.time.ZoneId getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public Clock withZone(java.time.ZoneId zone) {
			return this;
		}

		@Override
		public Instant instant() {
			return now;
		}
	}

	HandClock clock;
	BridgeAddresses addresses;

	@BeforeEach
	void fresh() {
		jdbc.sql("DELETE FROM play_bridge_address").update();
		clock = new HandClock();
		addresses = new BridgeAddresses(new BridgeAddressRepository(jdbc), "play.eregion.example, Other.Example ", Duration.ofMinutes(15), clock);
	}

	private static int status(Runnable call) {
		try {
			call.run();
		}
		catch (ApiException ex) {
			return ex.status().value();
		}
		return 200;
	}

	@Test
	void onlyHttpsQuickTunnelsOrListedHostsAreTaken() {
		Set<String> extra = Set.of("play.eregion.example");
		assertThat(BridgeAddresses.check("https://abc-def-ghi.trycloudflare.com", extra)).isEqualTo("https://abc-def-ghi.trycloudflare.com");
		assertThat(BridgeAddresses.check(" HTTPS://ABC.TryCloudflare.com/ ", extra)).isEqualTo("https://abc.trycloudflare.com");
		assertThat(BridgeAddresses.check("https://play.eregion.example:8443", extra)).isEqualTo("https://play.eregion.example:8443");
		assertThat(BridgeAddresses.check("https://abc.trycloudflare.com:443", extra)).isEqualTo("https://abc.trycloudflare.com");

		for (String bad : new String[] { null, "", "http://abc.trycloudflare.com", "wss://abc.trycloudflare.com", "https://trycloudflare.com",
				"https://.trycloudflare.com", "https://a.b.trycloudflare.com", "https://abc.trycloudflare.com.evil.example",
				"https://eviltrycloudflare.com", "https://abc.trycloudflare.com/ws", "https://abc.trycloudflare.com?x=1",
				"https://abc.trycloudflare.com#x", "https://user@abc.trycloudflare.com", "https://evil.example", "https://sub.play.eregion.example",
				"not a url", "https://" + "a".repeat(300) + ".trycloudflare.com" }) {
			assertThat(status(() -> BridgeAddresses.check(bad, extra))).as(String.valueOf(bad)).isEqualTo(HttpStatus.BAD_REQUEST.value());
		}
	}

	@Test
	void beforeAnyAnnouncementTheAddressIsUnknown() {
		assertThat(addresses.current()).isEqualTo(new BridgeAddresses.Current(null, BridgeAddresses.State.UNANNOUNCED));
	}

	@Test
	void anAnnouncedAddressIsOnlineUntilItGoesQuiet() {
		BridgeAddress first = addresses.announce("https://first-try.trycloudflare.com");
		assertThat(first.socketUrl()).isEqualTo("wss://first-try.trycloudflare.com");
		assertThat(first.announcedAt()).isEqualTo(clock.now);
		assertThat(addresses.current()).isEqualTo(new BridgeAddresses.Current("wss://first-try.trycloudflare.com", BridgeAddresses.State.ONLINE));

		// A restarted tunnel has a new address; the newest wins.
		clock.now = clock.now.plusSeconds(60);
		addresses.announce("https://second-try.trycloudflare.com");
		assertThat(addresses.current().socketUrl()).isEqualTo("wss://second-try.trycloudflare.com");

		// Heartbeats keep it fresh; fifteen minutes is still online, a second more is not.
		clock.now = clock.now.plus(Duration.ofMinutes(10));
		addresses.announce("https://second-try.trycloudflare.com");
		clock.now = clock.now.plus(Duration.ofMinutes(15));
		assertThat(addresses.current().state()).isEqualTo(BridgeAddresses.State.ONLINE);
		clock.now = clock.now.plusSeconds(1);
		assertThat(addresses.current()).isEqualTo(new BridgeAddresses.Current(null, BridgeAddresses.State.OFFLINE));

		// It comes back with the next heartbeat.
		addresses.announce("https://second-try.trycloudflare.com");
		assertThat(addresses.current().state()).isEqualTo(BridgeAddresses.State.ONLINE);
		assertThat(jdbc.sql("SELECT COUNT(*) FROM play_bridge_address").query(Integer.class).single()).isEqualTo(1);
	}

	@Test
	void aRefusedAddressLeavesTheOldOneInPlace() {
		addresses.announce("https://good.trycloudflare.com");
		assertThat(status(() -> addresses.announce("https://evil.example"))).isEqualTo(400);
		assertThat(addresses.announce("https://other.example").url()).as("listed hosts are trimmed and lower-cased").isEqualTo("https://other.example");
		assertThat(status(() -> addresses.announce("https://evil.example"))).isEqualTo(400);
		assertThat(addresses.current().socketUrl()).isEqualTo("wss://other.example");
	}

	@Test
	void theTicketAnswerCarriesTheAddressAndItsState() {
		Instant expires = Instant.parse("2026-12-15T12:01:00Z");
		LobbyService lobbies = new LobbyService(new LobbyRepository(null), new LookRepository(null), PlayTickets.off(), new io.eregion.deck.DeckRepository(null, null)) {
			@Override
			public Ticket ticket(String code, UUID userId) {
				return new Ticket("signed-ticket", expires);
			}
		};
		RateLimits limits = new RateLimits(new RateLimitProperties(
				true, false, "", 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 60, 2));
		LobbyController controller = new LobbyController(lobbies, limits, addresses);
		Jwt player = Jwt.withTokenValue("t").header("alg", "none").claim("sub", UUID.randomUUID().toString())
				.issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(3600)).build();

		assertThat(controller.ticket(player, "AbCd2345")).isEqualTo(new Ticket("signed-ticket", expires, null, "unannounced"));

		addresses.announce("https://live-one.trycloudflare.com");
		assertThat(controller.ticket(player, "AbCd2345")).isEqualTo(new Ticket("signed-ticket", expires, "wss://live-one.trycloudflare.com", "online"));

		clock.now = clock.now.plus(Duration.ofMinutes(16));
		assertThat(controller.ticket(player, "AbCd2345")).isEqualTo(new Ticket("signed-ticket", expires, null, "offline"));
	}
}
