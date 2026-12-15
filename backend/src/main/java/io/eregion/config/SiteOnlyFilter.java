package io.eregion.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * When the site runs on another host (Vercel) and the API has a public address of its own (Render, or a machine of its
 * own), only the site may call the API. The site's proxy (frontend/src/proxy.ts) sends EREGION_PROXY_SECRET as
 * X-Eregion-Proxy; any request without it is answered 404, as if nothing were there, so nobody can skip the site and its
 * limits. The health check stays open, for the host's own check and an uptime monitor. Installed only when a secret
 * is set: on one machine the site and the API share a proxy and there is no secret.
 *
 * The play bridge's paths are left to BridgeOnlyFilter, which answers 404 to anything without the bridge's own secret:
 * the bridge is a server of ours that may call the API directly, not through the site.
 */
final class SiteOnlyFilter extends OncePerRequestFilter {

	static final String SECRET_HEADER = "X-Eregion-Proxy";

	private final byte[] secret;

	SiteOnlyFilter(String secret) {
		this.secret = secret.getBytes(StandardCharsets.UTF_8);
	}

	@Override
	protected boolean shouldNotFilter(HttpServletRequest request) {
		String method = request.getMethod();
		if (BridgeOnlyFilter.isBridgePath(request.getRequestURI())) {
			return true;
		}
		return ("GET".equals(method) || "HEAD".equals(method)) && "/api/health".equals(request.getRequestURI());
	}

	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
			throws ServletException, IOException {
		String sent = request.getHeader(SECRET_HEADER);
		// Compared in constant time, so response times give away nothing about the secret.
		if (sent == null || !MessageDigest.isEqual(sent.getBytes(StandardCharsets.UTF_8), secret)) {
			response.setStatus(HttpStatus.NOT_FOUND.value());
			return;
		}
		chain.doFilter(request, response);
	}
}
