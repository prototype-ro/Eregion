package io.eregion.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class SiteOnlyFilterTest {

	private final SiteOnlyFilter filter = new SiteOnlyFilter("the-shared-secret");

	private MockHttpServletResponse run(MockHttpServletRequest request) throws Exception {
		MockHttpServletResponse response = new MockHttpServletResponse();
		filter.doFilter(request, response, new MockFilterChain());
		return response;
	}

	@Test
	void aCallWithoutTheSecretFindsNothing() throws Exception {
		assertThat(run(new MockHttpServletRequest("GET", "/api/explore")).getStatus()).isEqualTo(404);
	}

	@Test
	void aCallWithAWrongSecretFindsNothing() throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/auth/login");
		request.addHeader(SiteOnlyFilter.SECRET_HEADER, "the-shared-secreT");

		assertThat(run(request).getStatus()).isEqualTo(404);
	}

	@Test
	void theSitesProxyGoesThrough() throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/auth/login");
		request.addHeader(SiteOnlyFilter.SECRET_HEADER, "the-shared-secret");

		assertThat(run(request).getStatus()).isEqualTo(200);
	}

	@Test
	void theHealthCheckStaysOpenForTheHostAndUptimeMonitors() throws Exception {
		assertThat(run(new MockHttpServletRequest("GET", "/api/health")).getStatus()).isEqualTo(200);
		assertThat(run(new MockHttpServletRequest("HEAD", "/api/health")).getStatus()).isEqualTo(200);
	}

	@Test
	void onlyReadingTheHealthCheckIsOpen() throws Exception {
		assertThat(run(new MockHttpServletRequest("POST", "/api/health")).getStatus()).isEqualTo(404);
		assertThat(run(new MockHttpServletRequest("GET", "/api/health/../explore")).getStatus()).isEqualTo(404);
	}
}
