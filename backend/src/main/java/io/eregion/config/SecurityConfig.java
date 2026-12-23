package io.eregion.config;

import java.nio.charset.StandardCharsets;
import java.util.List;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import com.nimbusds.jose.jwk.source.ImmutableSecret;

/**
 * Stateless auth: the API issues HS256 JWTs itself and validates them with the Spring Security
 * resource server. The browser holds the token in an httpOnly cookie (see SessionCookie), and
 * SameOriginFilter protects cookie requests against cross-site forgery. No server sessions.
 */
@Configuration
public class SecurityConfig {

	@Bean
	SecretKey jwtSecretKey(JwtProperties properties, @org.springframework.beans.factory.annotation.Value("${eregion.env:dev}") String environment,
			@org.springframework.beans.factory.annotation.Value("${eregion.public-url:}") String publicUrl) {
		// A server people reach over HTTPS is a deployment even if EREGION_ENV was forgotten, and the default secret
		// is public in the repository: anyone could sign a login for any account with it.
		boolean deployed = "production".equalsIgnoreCase(environment) || publicUrl.startsWith("https://");
		if (deployed && isPlaceholder(properties.secret())) {
			throw new IllegalStateException("EREGION_JWT_SECRET is still the development default. Set a long random secret before running in production, for example the output of: openssl rand -base64 48");
		}
		byte[] bytes = properties.secret().getBytes(StandardCharsets.UTF_8);
		if (bytes.length < 32) {
			throw new IllegalStateException("eregion.jwt.secret must be at least 32 bytes");
		}
		return new SecretKeySpec(bytes, "HmacSHA256");
	}

	/** True for the secrets that ship in the repository, which anyone can read and use to forge a login. */
	static boolean isPlaceholder(String secret) {
		String lower = secret == null ? "" : secret.toLowerCase();
		return lower.startsWith("dev-only") || lower.contains("change-me") || lower.contains("changeme");
	}

	@Bean
	JwtEncoder jwtEncoder(SecretKey jwtSecretKey) {
		return new NimbusJwtEncoder(new ImmutableSecret<>(jwtSecretKey));
	}

	@Bean
	JwtDecoder jwtDecoder(SecretKey jwtSecretKey, io.eregion.auth.UserRepository users, io.eregion.auth.RevokedSessions revoked) {
		NimbusJwtDecoder decoder = NimbusJwtDecoder.withSecretKey(jwtSecretKey).macAlgorithm(MacAlgorithm.HS256).build();
		// A session is only good while its token version is the account's current one. Changing the password or
		// signing out everywhere moves the version on, and deleting the account removes it, so old tokens stop working at once.
		OAuth2TokenValidator<Jwt> current = token -> {
			Long claimed = token.getClaim("tv");
			Integer actual = users.tokenVersion(java.util.UUID.fromString(token.getSubject())).orElse(null);
			if (claimed == null || actual == null || claimed.intValue() != actual) {
				return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "The session has ended", null));
			}
			// Signed out: this one token was ended, the account's other sessions go on.
			if (token.getId() != null && revoked.isRevoked(java.util.UUID.fromString(token.getId()))) {
				return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "The session has ended", null));
			}
			return OAuth2TokenValidatorResult.success();
		};
		decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefault(), current));
		return decoder;
	}

	@Bean
	PasswordEncoder passwordEncoder() {
		return new BCryptPasswordEncoder();
	}

	/**
	 * Not a bean on purpose: Spring MVC already registers a CorsConfigurationSource of its own. The configured origins,
	 * plus the site's current tunnel address when it runs behind one (PublicSite), read on every request.
	 */
	static CorsConfigurationSource corsSource(CorsProperties properties, PublicSite site) {
		CorsConfiguration config = new CorsConfiguration();
		config.setAllowedOrigins(properties.allowedOrigins());
		config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
		config.setAllowedHeaders(List.of("Authorization", "Content-Type"));
		config.setMaxAge(3600L);
		UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
		source.registerCorsConfiguration("/api/**", config);
		return request -> {
			CorsConfiguration found = source.getCorsConfiguration(request);
			String origin = request.getHeader("Origin");
			if (found == null || !site.isTunnelOrigin(origin)) {
				return found;
			}
			// A copy with its own list: the copy constructor shares the list, and adding to it would keep the origin for good.
			CorsConfiguration withTunnel = new CorsConfiguration(found);
			List<String> origins = new java.util.ArrayList<>(found.getAllowedOrigins() == null ? List.of() : found.getAllowedOrigins());
			origins.add(origin);
			withTunnel.setAllowedOrigins(origins);
			return withTunnel;
		};
	}

	/**
	 * The play bridge's secret: optional (the bridge's paths find nothing without it), but when set it must be long, and
	 * it must not be a secret that opens anything else, since the bridge's server holds it.
	 */
	static void checkBridgeSecret(String bridgeSecret, String loginSecret, String proxySecret) {
		if (bridgeSecret == null || bridgeSecret.isBlank()) {
			return;
		}
		if (bridgeSecret.getBytes(StandardCharsets.UTF_8).length < 32) {
			throw new IllegalStateException("EREGION_PLAY_BRIDGE_SECRET must be at least 32 bytes, for example the output of: openssl rand -base64 48");
		}
		if (bridgeSecret.equals(loginSecret) || bridgeSecret.equals(proxySecret)) {
			throw new IllegalStateException("EREGION_PLAY_BRIDGE_SECRET must differ from EREGION_JWT_SECRET and EREGION_PROXY_SECRET");
		}
	}

	@Bean
	SecurityFilterChain securityFilterChain(HttpSecurity http, CorsProperties corsProperties, PublicSite site, JwtDecoder jwtDecoder, JwtProperties jwtProperties,
			@org.springframework.beans.factory.annotation.Value("${eregion.rate.proxy-secret:}") String proxySecret,
			@org.springframework.beans.factory.annotation.Value("${eregion.play.bridge-secret:}") String bridgeSecret) throws Exception {
		checkBridgeSecret(bridgeSecret, jwtProperties.secret(), proxySecret);
		if (!proxySecret.isBlank()) {
			// The site runs on another host and is the only caller the API answers; see SiteOnlyFilter.
			http.addFilterBefore(new SiteOnlyFilter(proxySecret), org.springframework.security.web.context.SecurityContextHolderFilter.class);
		}
		// The play bridge's paths answer only to its own secret, directly or through the site's proxy; see BridgeOnlyFilter.
		http.addFilterBefore(new BridgeOnlyFilter(bridgeSecret), BearerTokenAuthenticationFilter.class);
		http
				.csrf(csrf -> csrf.disable())
				.headers(headers -> headers
						.referrerPolicy(referrer -> referrer.policy(org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN))
						.addHeaderWriter(new org.springframework.security.web.header.writers.StaticHeadersWriter("Permissions-Policy", "camera=(), microphone=(), geolocation=()")))
				.cors(c -> c.configurationSource(corsSource(corsProperties, site)))
				.sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
				.authorizeHttpRequests(auth -> auth
						.requestMatchers("/api/auth/**", "/api/health", "/error", "/api/digest/unsubscribe").permitAll()
						// Public decks and the art in them can be read without an account.
						.requestMatchers(org.springframework.http.HttpMethod.GET, "/api/explore", "/api/explore/*", "/api/explore/*/analysis", "/api/explore/commanders", "/api/explore/*/history", "/api/explore/*/diff", "/api/custom-printings/*/image").permitAll()
						// Only the play bridge, let in by BridgeOnlyFilter; without that filter these paths stay shut.
						.requestMatchers("/api/play/bridge/**").hasRole(BridgeOnlyFilter.ROLE)
						.anyRequest().authenticated())
				.addFilterBefore(new SameOriginFilter(corsProperties.allowedOrigins(), site::isTunnelOrigin), BearerTokenAuthenticationFilter.class)
				.oauth2ResourceServer(oauth -> oauth
						.bearerTokenResolver(new SessionTokenResolver(jwtDecoder))
						.jwt(Customizer.withDefaults()));
		return http.build();
	}
}
