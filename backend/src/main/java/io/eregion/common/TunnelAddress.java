package io.eregion.common;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Public addresses that come and go: the site and the play bridge run on the owner's PC behind Cloudflare quick
 * tunnels, whose https://&lt;random&gt;.trycloudflare.com names change on every restart. Only https addresses on a quick
 * tunnel, or on a host named in an allowlist (a fixed domain later), are taken.
 */
public final class TunnelAddress {

	public static final String QUICK_TUNNEL_SUFFIX = ".trycloudflare.com";
	static final int MAX_URL_LENGTH = 255;
	private static final Pattern LABEL = Pattern.compile("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?");
	private static final Pattern HOSTNAME = Pattern.compile("\"hostname\"\\s*:\\s*\"([^\"]*)\"");

	private TunnelAddress() {
	}

	/** A comma-separated allowlist as lower-case hosts. */
	public static Set<String> hosts(String csv) {
		return csv == null ? Set.of()
				: Arrays.stream(csv.split(",")).map(h -> h.trim().toLowerCase(Locale.ROOT)).filter(h -> !h.isEmpty()).collect(Collectors.toUnmodifiableSet());
	}

	/**
	 * The address as stored, https://host[:port] with no path, or 400. Only https, no user, no query, no fragment, no path
	 * but "/", and a host that is a quick tunnel (one label before .trycloudflare.com) or one of the extra hosts.
	 */
	public static String check(String url, Set<String> extraHosts) {
		if (url == null || url.isBlank() || url.length() > MAX_URL_LENGTH) {
			throw ApiException.badRequest("url must be an https address");
		}
		URI uri;
		try {
			uri = new URI(url.trim());
		}
		catch (URISyntaxException ex) {
			throw ApiException.badRequest("url must be an https address");
		}
		if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getRawUserInfo() != null || uri.getRawQuery() != null
				|| uri.getRawFragment() != null || (uri.getRawPath() != null && !uri.getRawPath().isEmpty() && !uri.getRawPath().equals("/"))) {
			throw ApiException.badRequest("url must be an https address with no path, query or user");
		}
		String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
		if (!allowedHost(host, extraHosts)) {
			throw ApiException.badRequest("url host must be a trycloudflare.com quick tunnel or an allowed host");
		}
		return "https://" + host + (uri.getPort() == -1 || uri.getPort() == 443 ? "" : ":" + uri.getPort());
	}

	private static boolean allowedHost(String host, Set<String> extraHosts) {
		if (extraHosts.contains(host)) {
			return true;
		}
		if (!host.endsWith(QUICK_TUNNEL_SUFFIX)) {
			return false;
		}
		return LABEL.matcher(host.substring(0, host.length() - QUICK_TUNNEL_SUFFIX.length())).matches();
	}

	/**
	 * cloudflared's metrics answer GET /quicktunnel with {"hostname":"&lt;name&gt;.trycloudflare.com"}; this turns it into
	 * https://&lt;name&gt;.trycloudflare.com, or null while the tunnel has no name yet (an empty hostname) or the answer has none.
	 */
	public static String fromQuickTunnelJson(String json) {
		if (json == null) {
			return null;
		}
		Matcher m = HOSTNAME.matcher(json);
		if (!m.find()) {
			return null;
		}
		String host = m.group(1).trim();
		if (host.regionMatches(true, 0, "https://", 0, 8)) {
			host = host.substring(8);
		}
		host = host.replaceAll("/+$", "").toLowerCase(Locale.ROOT);
		return host.isEmpty() ? null : "https://" + host;
	}
}
