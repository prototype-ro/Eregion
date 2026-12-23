package io.eregion.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.cors.CorsConfiguration;

import com.sun.net.httpserver.HttpServer;

import io.eregion.auth.SessionCookie;
import io.eregion.common.TunnelAddress;
import jakarta.servlet.http.Cookie;

/** The site's address follows its quick tunnel: links in emails and the origins the API accepts. */
class PublicSiteTest {

	/** A stand-in for cloudflared's metrics server; the test sets what /quicktunnel answers. */
	HttpServer metrics;
	final AtomicReference<String> answer = new AtomicReference<>("{\"hostname\":\"\"}");

	@BeforeEach
	void start() throws IOException {
		metrics = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		metrics.createContext("/quicktunnel", exchange -> {
			byte[] body = answer.get().getBytes(StandardCharsets.UTF_8);
			exchange.sendResponseHeaders(200, body.length);
			exchange.getResponseBody().write(body);
			exchange.close();
		});
		metrics.start();
	}

	@AfterEach
	void stop() {
		metrics.stop(0);
	}

	private PublicSite site() {
		return new PublicSite("https://configured.example/", "http://127.0.0.1:" + metrics.getAddress().getPort() + "/", "fixed.example");
	}

	@Test
	void followsTheTunnelOnceItHasAnAddress() {
		PublicSite site = site();
		site.poll();
		assertThat(site.url()).as("no tunnel name yet").isEqualTo("https://configured.example");
		assertThat(site.isTunnelOrigin("https://configured.example")).isFalse();

		answer.set("{\"hostname\":\"first-name.trycloudflare.com\"}");
		site.poll();
		assertThat(site.url()).isEqualTo("https://first-name.trycloudflare.com");
		assertThat(site.isTunnelOrigin("https://first-name.trycloudflare.com")).isTrue();

		answer.set("{\"hostname\":\"second-name.trycloudflare.com\"}");
		site.poll();
		assertThat(site.url()).isEqualTo("https://second-name.trycloudflare.com");
		assertThat(site.isTunnelOrigin("https://first-name.trycloudflare.com")).as("the old address is no longer an origin").isFalse();
	}

	@Test
	void anAddressThatIsNotATunnelIsIgnoredAndTheLastGoodOneStays() {
		PublicSite site = site();
		answer.set("{\"hostname\":\"good.trycloudflare.com\"}");
		site.poll();
		answer.set("{\"hostname\":\"evil.example\"}");
		site.poll();
		assertThat(site.url()).isEqualTo("https://good.trycloudflare.com");
		answer.set("{\"hostname\":\"fixed.example\"}");
		site.poll();
		assertThat(site.url()).as("an allowlisted host").isEqualTo("https://fixed.example");
		metrics.stop(0);
		site.poll();
		assertThat(site.url()).as("metrics gone: the last address stays").isEqualTo("https://fixed.example");
	}

	@Test
	void withoutMetricsItIsTheConfiguredAddress() {
		PublicSite site = PublicSite.fixed("https://eregion.example/");
		site.poll();
		assertThat(site.url()).isEqualTo("https://eregion.example");
		assertThat(site.isTunnelOrigin("https://eregion.example")).isFalse();
		assertThat(site.isTunnelOrigin(null)).isFalse();
	}

	@Test
	void quickTunnelAnswersAreRead() {
		assertThat(TunnelAddress.fromQuickTunnelJson("{\"hostname\":\"Abc.trycloudflare.com\"}")).isEqualTo("https://abc.trycloudflare.com");
		assertThat(TunnelAddress.fromQuickTunnelJson("{\"hostname\": \"https://abc.trycloudflare.com/\"}")).isEqualTo("https://abc.trycloudflare.com");
		assertThat(TunnelAddress.fromQuickTunnelJson("{\"hostname\":\"\"}")).isNull();
		assertThat(TunnelAddress.fromQuickTunnelJson("not json")).isNull();
	}

	@Test
	void theTunnelsOriginPassesCorsAndTheSameOriginCheckOthersDoNot() throws Exception {
		PublicSite site = site();
		answer.set("{\"hostname\":\"live.trycloudflare.com\"}");
		site.poll();
		var cors = SecurityConfig.corsSource(new CorsProperties(List.of("http://localhost:3000")), site);

		CorsConfiguration tunnel = cors.getCorsConfiguration(request("https://live.trycloudflare.com"));
		assertThat(tunnel.checkOrigin("https://live.trycloudflare.com")).isEqualTo("https://live.trycloudflare.com");
		assertThat(tunnel.checkOrigin("http://localhost:3000")).isNotNull();
		CorsConfiguration other = cors.getCorsConfiguration(request("https://other.trycloudflare.com"));
		assertThat(other.checkOrigin("https://other.trycloudflare.com")).isNull();

		// The tunnel moves: its old address is refused from then on.
		answer.set("{\"hostname\":\"moved.trycloudflare.com\"}");
		site.poll();
		assertThat(cors.getCorsConfiguration(request("https://live.trycloudflare.com")).checkOrigin("https://live.trycloudflare.com")).isNull();
		assertThat(cors.getCorsConfiguration(request("https://moved.trycloudflare.com")).checkOrigin("https://moved.trycloudflare.com")).isNotNull();
		answer.set("{\"hostname\":\"live.trycloudflare.com\"}");
		site.poll();

		SameOriginFilter filter = new SameOriginFilter(List.of("http://localhost:3000"), site::isTunnelOrigin);
		assertThat(sameOrigin(filter, "https://live.trycloudflare.com")).isEqualTo(200);
		assertThat(sameOrigin(filter, "https://other.trycloudflare.com")).isEqualTo(403);
		assertThat(sameOrigin(filter, "http://localhost:3000")).isEqualTo(200);
	}

	private static MockHttpServletRequest request(String origin) {
		MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/decks");
		request.setRequestURI("/api/decks");
		request.addHeader("Origin", origin);
		return request;
	}

	private static int sameOrigin(SameOriginFilter filter, String origin) throws Exception {
		MockHttpServletRequest request = request(origin);
		request.setCookies(new Cookie(SessionCookie.NAME, "a-login"));
		MockHttpServletResponse response = new MockHttpServletResponse();
		filter.doFilter(request, response, new MockFilterChain());
		return response.getStatus();
	}
}
