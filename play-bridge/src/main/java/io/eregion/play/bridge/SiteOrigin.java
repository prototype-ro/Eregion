package io.eregion.play.bridge;

import java.io.IOException;
import java.time.Duration;
import java.util.Arrays;

/**
 * Which page origins may open a game connection. BRIDGE_ALLOWED_ORIGIN lists fixed ones; when the site itself runs
 * behind a Cloudflare quick tunnel (a new random https://&lt;name&gt;.trycloudflare.com on every restart),
 * EREGION_SITE_TUNNEL_METRICS points at that tunnel's cloudflared metrics and its current address, read every 15 s,
 * is allowed too. With neither set every origin is allowed (local development), as before.
 */
public final class SiteOrigin {

    static final Duration POLL = Duration.ofSeconds(15);

    private final String configured;
    private final String metricsUrl;
    private final AddressAnnouncer.Net net;
    private volatile String tunnel;
    private String lastProblem;

    SiteOrigin(String configured, String metrics, AddressAnnouncer.Net net) {
        this.configured = configured == null ? "" : configured.trim();
        this.metricsUrl = metrics == null || metrics.isBlank() ? null : metrics.trim().replaceAll("/+$", "") + "/quicktunnel";
        this.net = net;
    }

    public static SiteOrigin from(Config config) {
        return new SiteOrigin(config.allowedOrigin(), config.siteTunnelMetrics(), new AddressAnnouncer.HttpNet(""));
    }

    /** Whether a page at this origin may connect. */
    public boolean allows(String origin) {
        String now = tunnel;
        if (configured.isBlank() && metricsUrl == null) {
            return true;
        }
        if (origin == null) {
            return false;
        }
        return origin.equals(now) || Arrays.stream(configured.split(",")).map(String::trim).filter(s -> !s.isEmpty()).anyMatch(origin::equals);
    }

    /** The tunnel's current site origin, or null. */
    String tunnel() {
        return tunnel;
    }

    /** Reads the site tunnel's address once; keeps the last good one when it cannot. */
    void refresh() {
        if (metricsUrl == null) {
            return;
        }
        try {
            String url = AddressAnnouncer.parseQuickTunnel(net.get(metricsUrl));
            if (url == null) {
                problem("the site's tunnel has no address yet");
                return;
            }
            if (!url.endsWith(".trycloudflare.com")) {
                problem("the site's tunnel address is not a trycloudflare.com address: " + url);
                return;
            }
            if (!url.equals(tunnel)) {
                System.out.println("[bridge] site origin allowed to connect: " + url);
                tunnel = url;
            }
            lastProblem = null;
        } catch (IOException | RuntimeException e) {
            problem("cloudflared metrics for the site cannot be read (" + e.getMessage() + ")");
        }
    }

    /** Refreshes every {@link #POLL} on a daemon thread, when there are metrics to read. */
    public SiteOrigin start() {
        if (metricsUrl == null) {
            return this;
        }
        refresh();
        Thread thread = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) {
                try {
                    Thread.sleep(POLL.toMillis());
                } catch (InterruptedException e) {
                    return;
                }
                refresh();
            }
        }, "site-origin");
        thread.setDaemon(true);
        thread.start();
        return this;
    }

    private void problem(String what) {
        if (!what.equals(lastProblem)) {
            System.err.println("[bridge] " + what + "; keeping " + (tunnel == null ? "no tunnel origin" : tunnel));
            lastProblem = what;
        }
    }
}
