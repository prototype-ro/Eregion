package io.eregion.config;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Objects;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import io.eregion.common.ApiException;
import io.eregion.common.TunnelAddress;

/**
 * The address people reach the site at, for links in emails and for the origins the API accepts requests from.
 *
 * <p>Normally EREGION_PUBLIC_URL. When the site runs behind a Cloudflare quick tunnel, whose random
 * https://&lt;name&gt;.trycloudflare.com address changes on every restart, EREGION_SITE_TUNNEL_METRICS points at that
 * tunnel's cloudflared metrics server and its /quicktunnel answer is read every 15 seconds; the address found there
 * wins over EREGION_PUBLIC_URL and is also accepted as an origin (CORS and SameOriginFilter) next to
 * EREGION_CORS_ORIGINS. Only https quick tunnels, or hosts listed in EREGION_SITE_HOSTS, are taken.
 */
@Component
public class PublicSite {

	private static final Logger log = LoggerFactory.getLogger(PublicSite.class);

	private final String configured;
	private final String metricsUrl;
	private final Set<String> extraHosts;
	private final HttpClient http;
	private volatile String tunnel;
	private volatile String lastProblem;

	@Autowired
	public PublicSite(@Value("${eregion.public-url:http://localhost:3000}") String configured,
			@Value("${eregion.site.tunnel-metrics:}") String metrics,
			@Value("${eregion.site.hosts:}") String extraHosts) {
		this.configured = configured == null ? "" : configured.replaceAll("/+$", "");
		this.metricsUrl = metrics == null || metrics.isBlank() ? null : metrics.trim().replaceAll("/+$", "") + "/quicktunnel";
		this.extraHosts = TunnelAddress.hosts(extraHosts);
		this.http = metricsUrl == null ? null : HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
	}

	/** A fixed address, for tests and tools. */
	public static PublicSite fixed(String url) {
		return new PublicSite(url, "", "");
	}

	/** The site's address with no trailing slash: the tunnel's while one is known, else EREGION_PUBLIC_URL. */
	public String url() {
		String now = tunnel;
		return now != null ? now : configured;
	}

	/** True when the origin is the tunnel's current address (the configured origins are checked elsewhere). */
	public boolean isTunnelOrigin(String origin) {
		return origin != null && origin.equals(tunnel);
	}

	/** Takes an address read from the tunnel, if it passes the checks; logs a change. Null clears nothing. */
	void found(String url) {
		if (url == null) {
			return;
		}
		String clean = TunnelAddress.check(url, extraHosts);
		if (!Objects.equals(clean, tunnel)) {
			log.info("The site's public address is now {}", clean);
			tunnel = clean;
		}
	}

	@Scheduled(initialDelay = 0, fixedDelayString = "${eregion.site.poll-ms:15000}")
	void poll() {
		if (metricsUrl == null) {
			return;
		}
		try {
			HttpResponse<String> res = http.send(HttpRequest.newBuilder(URI.create(metricsUrl)).timeout(Duration.ofSeconds(5)).GET().build(),
					HttpResponse.BodyHandlers.ofString());
			if (res.statusCode() != 200) {
				problem("cloudflared metrics answered " + res.statusCode());
				return;
			}
			String url = TunnelAddress.fromQuickTunnelJson(res.body());
			if (url == null) {
				problem("the site's tunnel has no address yet");
				return;
			}
			found(url);
			lastProblem = null;
		}
		catch (ApiException ex) {
			problem("the site's tunnel address was refused: " + ex.getMessage());
		}
		catch (java.io.IOException ex) {
			problem("cloudflared metrics cannot be read (" + ex.getMessage() + ")");
		}
		catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
		}
	}

	private void problem(String what) {
		if (!what.equals(lastProblem)) {
			log.warn("Site address not updated: {}; still using {}", what, url());
			lastProblem = what;
		}
	}
}
