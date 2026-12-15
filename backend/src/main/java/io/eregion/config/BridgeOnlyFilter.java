package io.eregion.config;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.preauth.PreAuthenticatedAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * The play bridge's own door into the API. Everything under /api/play/bridge/ is for the bridge, a server of ours, and
 * nobody else: a request there must carry EREGION_PLAY_BRIDGE_SECRET as X-Eregion-Bridge-Secret, compared in constant
 * time, or it is answered 404 as if nothing were there. That includes every request while no secret is set. A request
 * that carries it is let in as the bridge (ROLE_BRIDGE), never as a player. The bridge may call the API directly or
 * through the site's proxy; SiteOnlyFilter leaves these paths to this filter.
 */
final class BridgeOnlyFilter extends OncePerRequestFilter {

	static final String PREFIX = "/api/play/bridge/";
	static final String SECRET_HEADER = "X-Eregion-Bridge-Secret";
	static final String ROLE = "BRIDGE";

	/** Null when no secret is set. */
	private final byte[] secret;

	BridgeOnlyFilter(String secret) {
		this.secret = secret == null || secret.isBlank() ? null : secret.getBytes(StandardCharsets.UTF_8);
	}

	/** The bridge's paths, as the request names them. */
	static boolean isBridgePath(String uri) {
		return uri != null && (uri.startsWith(PREFIX) || uri.equals("/api/play/bridge"));
	}

	@Override
	protected boolean shouldNotFilter(HttpServletRequest request) {
		return !isBridgePath(request.getRequestURI());
	}

	@Override
	protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
			throws ServletException, IOException {
		String sent = request.getHeader(SECRET_HEADER);
		if (secret == null || sent == null || !plain(request.getRequestURI())
				|| !MessageDigest.isEqual(sent.getBytes(StandardCharsets.UTF_8), secret)) {
			response.setStatus(HttpStatus.NOT_FOUND.value());
			return;
		}
		Authentication bridge = new PreAuthenticatedAuthenticationToken("play-bridge", null, List.of(new SimpleGrantedAuthority("ROLE_" + ROLE)));
		SecurityContext context = SecurityContextHolder.getContextHolderStrategy().createEmptyContext();
		context.setAuthentication(bridge);
		SecurityContextHolder.getContextHolderStrategy().setContext(context);
		chain.doFilter(request, response);
	}

	/** The bridge's paths hold only letters, digits and slashes; anything that could lead elsewhere finds nothing. */
	private static boolean plain(String uri) {
		return !uri.contains("..") && !uri.contains("//") && !uri.contains(";") && !uri.contains("%") && !uri.contains("\\");
	}
}
