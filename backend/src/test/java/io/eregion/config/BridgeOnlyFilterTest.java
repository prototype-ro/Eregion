package io.eregion.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import io.eregion.auth.SessionCookie;
import jakarta.servlet.http.Cookie;

/** The play bridge's door: only its own secret opens it, and only its own paths are behind it. */
class BridgeOnlyFilterTest {

	private static final String SECRET = "the-bridge-secret-which-is-long-enough-123456";

	private final BridgeOnlyFilter filter = new BridgeOnlyFilter(SECRET);

	@AfterEach
	void forget() {
		SecurityContextHolder.clearContext();
	}

	private static MockHttpServletRequest request(String method, String uri, String secret) {
		MockHttpServletRequest request = new MockHttpServletRequest(method, uri);
		request.setRequestURI(uri);
		if (secret != null) {
			request.addHeader(BridgeOnlyFilter.SECRET_HEADER, secret);
		}
		return request;
	}

	/** Runs the filter; returns the status and, when it let the request through, who the request ran as. */
	private record Outcome(int status, boolean passed, Authentication as) {
	}

	private Outcome run(BridgeOnlyFilter filter, MockHttpServletRequest request) throws Exception {
		MockHttpServletResponse response = new MockHttpServletResponse();
		AtomicReference<Authentication> as = new AtomicReference<>();
		MockFilterChain chain = new MockFilterChain(new jakarta.servlet.http.HttpServlet() {
			@Override
			protected void service(jakarta.servlet.http.HttpServletRequest req, jakarta.servlet.http.HttpServletResponse res) {
				as.set(SecurityContextHolder.getContext().getAuthentication());
			}
		});
		filter.doFilter(request, response, chain);
		return new Outcome(response.getStatus(), chain.getRequest() != null, as.get());
	}

	@Test
	void theBridgeWithItsSecretGoesInAsTheBridge() throws Exception {
		Outcome outcome = run(filter, request("GET", "/api/play/bridge/lobbies/AbCd2345", SECRET));

		assertThat(outcome.passed()).isTrue();
		assertThat(outcome.as().getAuthorities()).extracting(GrantedAuthority::getAuthority).containsExactly("ROLE_BRIDGE");
	}

	@Test
	void noSecretOrAWrongOneFindsNothing() throws Exception {
		assertThat(run(filter, request("GET", "/api/play/bridge/lobbies/AbCd2345", null))).extracting(Outcome::status, Outcome::passed)
				.containsExactly(404, false);
		assertThat(run(filter, request("POST", "/api/play/bridge/lobbies/AbCd2345/finished", SECRET + "x"))).extracting(Outcome::status, Outcome::passed)
				.containsExactly(404, false);
		assertThat(run(filter, request("GET", "/api/play/bridge/lobbies/AbCd2345", ""))).extracting(Outcome::status).isEqualTo(404);
		assertThat(run(filter, request("POST", "/api/play/bridge/lobbies/AbCd2345/begun", null))).extracting(Outcome::status, Outcome::passed)
				.containsExactly(404, false);
	}

	@Test
	void onlyTheBridgeCanAnnounceItsAddress() throws Exception {
		assertThat(run(filter, request("PUT", "/api/play/bridge/address", null))).extracting(Outcome::status, Outcome::passed)
				.containsExactly(404, false);
		assertThat(run(filter, request("PUT", "/api/play/bridge/address", SECRET + "x"))).extracting(Outcome::status, Outcome::passed)
				.containsExactly(404, false);
		Outcome bridge = run(filter, request("PUT", "/api/play/bridge/address", SECRET));
		assertThat(bridge.passed()).isTrue();
		assertThat(bridge.as().getAuthorities()).extracting(GrantedAuthority::getAuthority).containsExactly("ROLE_BRIDGE");
	}

	@Test
	void aPlayersLoginDoesNotOpenIt() throws Exception {
		MockHttpServletRequest request = request("GET", "/api/play/bridge/lobbies/AbCd2345", null);
		request.setCookies(new Cookie(SessionCookie.NAME, "a-real-login"));
		request.addHeader("Authorization", "Bearer a-real-login");

		assertThat(run(filter, request).status()).isEqualTo(404);
	}

	@Test
	void withoutAConfiguredSecretNothingOpensIt() throws Exception {
		BridgeOnlyFilter unset = new BridgeOnlyFilter("");

		assertThat(run(unset, request("GET", "/api/play/bridge/lobbies/AbCd2345", "")).status()).isEqualTo(404);
		assertThat(run(unset, request("GET", "/api/play/bridge/lobbies/AbCd2345", SECRET)).status()).isEqualTo(404);
	}

	@Test
	void pathsThatCouldLeadElsewhereFindNothingEvenWithTheSecret() throws Exception {
		for (String uri : new String[] { "/api/play/bridge/../lobbies/AbCd2345", "/api/play/bridge/lobbies/%2e%2e/x",
				"/api/play/bridge//lobbies/AbCd2345", "/api/play/bridge/lobbies;x=1/AbCd2345" }) {
			assertThat(run(filter, request("GET", uri, SECRET)).status()).as(uri).isEqualTo(404);
		}
	}

	@Test
	void everyOtherPathIsLeftAlone() throws Exception {
		Outcome outcome = run(filter, request("GET", "/api/play/lobbies/AbCd2345", null));

		assertThat(outcome.passed()).isTrue();
		assertThat(outcome.as()).isNull();
	}

	@Test
	void theSitesProxyCheckLeavesTheBridgesPathsToThisFilter() throws Exception {
		SiteOnlyFilter site = new SiteOnlyFilter("the-proxy-secret");
		MockHttpServletResponse direct = new MockHttpServletResponse();
		MockFilterChain chain = new MockFilterChain();

		site.doFilter(request("GET", "/api/play/bridge/lobbies/AbCd2345", SECRET), direct, chain);

		assertThat(chain.getRequest()).isNotNull();
		MockHttpServletResponse elsewhere = new MockHttpServletResponse();
		site.doFilter(request("GET", "/api/play/lobbies/AbCd2345", SECRET), elsewhere, new MockFilterChain());
		assertThat(elsewhere.getStatus()).isEqualTo(404);
	}

	@Test
	void aLoginTokenIsNotReadOnTheBridgesPaths() {
		SessionTokenResolver resolver = new SessionTokenResolver(token -> {
			throw new org.springframework.security.oauth2.jwt.BadJwtException("never asked");
		});
		MockHttpServletRequest request = request("POST", "/api/play/bridge/lobbies/AbCd2345/finished", SECRET);
		request.addHeader("Authorization", "Bearer stale");

		assertThat(resolver.resolve(request)).isNull();
	}

	@Test
	void theBridgeSecretMustBeLongAndItsOwn() {
		SecurityConfig.checkBridgeSecret("", "login", "proxy");
		SecurityConfig.checkBridgeSecret(SECRET, "login", "proxy");

		assertThatThrownBy(() -> SecurityConfig.checkBridgeSecret("short", "login", "proxy")).hasMessageContaining("32 bytes");
		assertThatThrownBy(() -> SecurityConfig.checkBridgeSecret(SECRET, SECRET, "proxy")).hasMessageContaining("must differ");
		assertThatThrownBy(() -> SecurityConfig.checkBridgeSecret(SECRET, "login", SECRET)).hasMessageContaining("must differ");
	}
}
