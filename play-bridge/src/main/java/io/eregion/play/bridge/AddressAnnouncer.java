package io.eregion.play.bridge;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;

/**
 * Tells the Eregion API where browsers reach this bridge (PUT /api/play/bridge/address), so the site needs no rebuild
 * when a Cloudflare quick tunnel comes back with a new random https://&lt;name&gt;.trycloudflare.com address.
 *
 * <p>The address is either fixed ({@code EREGION_PLAY_PUBLIC_URL}) or read from cloudflared's metrics server
 * ({@code EREGION_PLAY_TUNNEL_METRICS}, its {@code /quicktunnel} answers {@code {"hostname":"..."}}), which is
 * read again every {@link #POLL} so a restarted tunnel is announced within seconds and the bridge never restarts.
 * The same address is announced again every {@link #HEARTBEAT}; the API counts it offline after 15 minutes of
 * silence. A failed announcement is retried after 5 s, doubling up to the heartbeat. With neither variable set
 * nothing runs.
 */
public final class AddressAnnouncer {

    static final Duration HEARTBEAT = Duration.ofMinutes(5);
    static final Duration POLL = Duration.ofSeconds(15);
    static final Duration FIRST_RETRY = Duration.ofSeconds(5);

    /** The two calls this makes, so tests can stand in for the network. */
    interface Net {
        /** The body of a GET, or an IOException when it does not answer 200. */
        String get(String url) throws IOException;

        /** The status of a PUT of a JSON body with the bridge secret. */
        int put(String url, String json) throws IOException;
    }

    private final String endpoint;
    private final String fixedUrl;
    private final String metricsUrl;
    private final Net net;

    private String announced;
    private Instant announcedAt;
    private int failures;
    private String lastProblem;

    AddressAnnouncer(String apiUrl, String fixedUrl, String metricsUrl, Net net) {
        this.endpoint = apiUrl + "/api/play/bridge/address";
        this.fixedUrl = blankToNull(fixedUrl);
        this.metricsUrl = blankToNull(metricsUrl) == null ? null : trimSlash(metricsUrl.trim()) + "/quicktunnel";
        this.net = net;
    }

    /** Null when neither a public address nor a tunnel metrics address is set: local development, nothing to do. */
    public static AddressAnnouncer from(Config config) {
        if (blankToNull(config.publicUrl()) == null && blankToNull(config.tunnelMetrics()) == null) {
            return null;
        }
        return new AddressAnnouncer(config.apiUrl(), config.publicUrl(), config.tunnelMetrics(), new HttpNet(config.bridgeSecret()));
    }

    /** Runs {@link #step} forever on a daemon thread. */
    public void start() {
        Thread thread = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted()) {
                Duration wait = step(Instant.now());
                try {
                    Thread.sleep(wait.toMillis());
                } catch (InterruptedException e) {
                    return;
                }
            }
        }, "address-announcer");
        thread.setDaemon(true);
        thread.start();
        System.out.println("[bridge] announcing the public address to the API from "
                + (fixedUrl != null ? "EREGION_PLAY_PUBLIC_URL" : "cloudflared metrics " + metricsUrl));
    }

    /** One round: find the address, announce it when it is new or due, and say how long to wait for the next round. */
    Duration step(Instant now) {
        String url;
        try {
            url = fixedUrl != null ? fixedUrl : parseQuickTunnel(net.get(metricsUrl));
        } catch (IOException | RuntimeException e) {
            return failed("cloudflared metrics cannot be read (" + e.getMessage() + ")");
        }
        if (url == null) {
            return failed("cloudflared has no quick tunnel address yet");
        }
        Duration idle = fixedUrl != null ? HEARTBEAT : POLL;
        if (url.equals(announced) && announcedAt != null && Duration.between(announcedAt, now).compareTo(HEARTBEAT) < 0) {
            Duration due = HEARTBEAT.minus(Duration.between(announcedAt, now));
            return due.compareTo(idle) < 0 ? due : idle;
        }
        int status;
        try {
            JsonObject body = new JsonObject();
            body.addProperty("url", url);
            status = net.put(endpoint, body.toString());
        } catch (IOException | RuntimeException e) {
            return failed("the Eregion API cannot be reached (" + e.getMessage() + ")");
        }
        if (status / 100 != 2) {
            return failed("the Eregion API answered " + status + " to the address " + url
                    + (status == 404 ? " (wrong EREGION_PLAY_BRIDGE_SECRET, or an API without this endpoint)" : "")
                    + (status == 400 ? " (not an https trycloudflare.com address or one of EREGION_PLAY_BRIDGE_HOSTS)" : ""));
        }
        if (!url.equals(announced)) {
            System.out.println("[bridge] public address announced: " + url);
        }
        announced = url;
        announcedAt = now;
        failures = 0;
        lastProblem = null;
        return idle;
    }

    /** What was last announced, or null. */
    String announced() {
        return announced;
    }

    private Duration failed(String problem) {
        if (!problem.equals(lastProblem)) {
            System.err.println("[bridge] public address not announced: " + problem + "; trying again");
            lastProblem = problem;
        }
        failures++;
        long seconds = FIRST_RETRY.getSeconds() << Math.min(failures - 1, 10);
        return seconds >= HEARTBEAT.getSeconds() ? HEARTBEAT : Duration.ofSeconds(seconds);
    }

    /**
     * {@code {"hostname":"abc.trycloudflare.com"}} (with or without a scheme) to https://abc.trycloudflare.com; null
     * while the tunnel has no address yet (cloudflared answers an empty hostname until it is registered).
     */
    static String parseQuickTunnel(String json) {
        JsonElement root = JsonParser.parseString(json);
        if (!root.isJsonObject()) {
            throw new IllegalArgumentException("not a JSON object");
        }
        JsonElement hostname = root.getAsJsonObject().get("hostname");
        if (hostname == null || hostname.isJsonNull()) {
            return null;
        }
        String host = hostname.getAsString().trim();
        if (host.regionMatches(true, 0, "https://", 0, 8)) {
            host = host.substring(8);
        }
        host = trimSlash(host).toLowerCase(Locale.ROOT);
        return host.isEmpty() ? null : "https://" + host;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String trimSlash(String s) {
        return s.endsWith("/") ? s.substring(0, s.length() - 1) : s;
    }

    /** The real network. */
    static final class HttpNet implements Net {
        private final String secret;
        private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

        HttpNet(String secret) {
            this.secret = secret;
        }

        @Override
        public String get(String url) throws IOException {
            HttpResponse<String> res = send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(5)).GET().build());
            if (res.statusCode() != 200) {
                throw new IOException("answered " + res.statusCode());
            }
            return res.body();
        }

        @Override
        public int put(String url, String json) throws IOException {
            return send(HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(20))
                    .header("X-Eregion-Bridge-Secret", secret)
                    .header("Content-Type", "application/json")
                    .PUT(HttpRequest.BodyPublishers.ofString(json)).build()).statusCode();
        }

        private HttpResponse<String> send(HttpRequest req) throws IOException {
            try {
                return http.send(req, HttpResponse.BodyHandlers.ofString());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted", e);
            }
        }
    }
}
