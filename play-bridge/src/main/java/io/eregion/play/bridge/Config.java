package io.eregion.play.bridge;

import java.nio.file.Path;
import java.util.Map;

/** Settings, all from environment variables (see README). */
public record Config(
        int port,
        String xmageHost,
        int xmagePort,
        String apiUrl,
        String bridgeSecret,
        String ticketSecret,
        boolean dev,
        Path devDecks,
        int idleMinutes,
        boolean stopAtOpponentEndStep,
        String allowedOrigin,
        String bindHost,
        int absentPassSeconds,
        int absentConcedeSeconds,
        int resultRetryMinutes,
        String publicUrl,
        String tunnelMetrics,
        String siteTunnelMetrics,
        int maxRooms,
        int maxRoomsPerUser,
        int maxPendingPerIp,
        int nudgeAwaySeconds,
        boolean faceAlias) {

    /** The extension's jar in an XMage server's {@code plugins/} folder, and its class in {@code config/config.xml}. */
    static final String MANUAL_JAR = "eregion-manual-1.4.63.jar";
    static final String MANUAL_CLASS = "io.eregion.xmage.manual.EregionHumanPlayer";

    /**
     * The XMage server runs Eregion's manual-action extension (play-engine-ext). {@code BRIDGE_MANUAL_ENGINE=on} or
     * {@code off} says so outright. Left out (or {@code auto}), it is on only when the server is the one on this
     * machine and its folder (the one holding the XMage jars this bridge runs on) has the extension installed. Off,
     * every table plays strict whatever its lobby says. On against a server without the extension is worse: that
     * server drops manual actions without a word, so on is never guessed.
     */
    public boolean manualEngine() {
        return manualEngine(System.getenv("BRIDGE_MANUAL_ENGINE"), xmageHost, xmageServerDir());
    }

    /** Why manual actions are on or off, for the line the bridge prints as it starts. */
    public String manualEngineReason() {
        String raw = System.getenv("BRIDGE_MANUAL_ENGINE");
        if (raw != null && !raw.isBlank() && !raw.trim().equalsIgnoreCase("auto")) {
            return "BRIDGE_MANUAL_ENGINE=" + raw.trim();
        }
        Path dir = xmageServerDir();
        if (!localHost(xmageHost)) {
            return "BRIDGE_MANUAL_ENGINE is not set and the engine is on another machine (" + xmageHost + ")";
        }
        return "BRIDGE_MANUAL_ENGINE is not set; the extension is " + (extensionInstalled(dir) ? "" : "not ") + "installed in " + dir;
    }

    static boolean manualEngine(String raw, String xmageHost, Path serverDir) {
        String v = raw == null ? "" : raw.trim();
        if (v.isEmpty() || v.equalsIgnoreCase("auto")) {
            return localHost(xmageHost) && extensionInstalled(serverDir);
        }
        return v.equalsIgnoreCase("on") || v.equalsIgnoreCase("true");
    }

    private static boolean localHost(String host) {
        String h = host == null ? "" : host.trim();
        return h.equalsIgnoreCase("localhost") || h.equals("127.0.0.1") || h.equals("::1");
    }

    /** The server folder has the extension's jar and its config names the extension's player class. */
    static boolean extensionInstalled(Path serverDir) {
        if (serverDir == null) {
            return false;
        }
        try {
            return java.nio.file.Files.isRegularFile(serverDir.resolve("plugins").resolve(MANUAL_JAR))
                    && java.nio.file.Files.readString(serverDir.resolve("config").resolve("config.xml")).contains(MANUAL_CLASS);
        } catch (java.io.IOException | RuntimeException e) {
            return false;
        }
    }

    /** The XMage server folder whose {@code lib/} holds the XMage jars this bridge runs on, or null. */
    static Path xmageServerDir() {
        Path jar = jarOf(mage.remote.SessionImpl.class);
        Path lib = jar == null ? null : jar.getParent();
        return lib == null ? null : lib.getParent();
    }

    static Path jarOf(Class<?> c) {
        try {
            java.security.CodeSource source = c.getProtectionDomain().getCodeSource();
            return source == null ? null : Path.of(source.getLocation().toURI()).toAbsolutePath().normalize();
        } catch (java.net.URISyntaxException | RuntimeException e) {
            return null;
        }
    }

    /** True when the server listens on this machine only. */
    public boolean loopbackOnly() {
        return bindHost.equals("127.0.0.1") || bindHost.equals("localhost") || bindHost.equals("::1");
    }

    public static Config fromEnv(Map<String, String> env, boolean devFlag) {
        boolean dev = devFlag || "true".equalsIgnoreCase(env.get("BRIDGE_DEV"));
        return new Config(
                intOf(env, "BRIDGE_PORT", 8787),
                env.getOrDefault("XMAGE_HOST", "localhost"),
                intOf(env, "XMAGE_PORT", 17171),
                trimSlash(env.getOrDefault("EREGION_API_URL", "http://localhost:8080")),
                secret(env, "EREGION_PLAY_BRIDGE_SECRET", env.getOrDefault("EREGION_BRIDGE_SECRET", "")),
                secret(env, "EREGION_PLAY_TICKET_SECRET", ""),
                dev,
                Path.of(env.getOrDefault("BRIDGE_DEV_DECKS", "dev-decks")),
                intOf(env, "BRIDGE_IDLE_MINUTES", 30),
                "true".equalsIgnoreCase(env.get("BRIDGE_STOP_AT_OPPONENT_END_STEP")),
                env.getOrDefault("BRIDGE_ALLOWED_ORIGIN", ""),
                env.getOrDefault("BRIDGE_BIND", dev ? "127.0.0.1" : "0.0.0.0").trim(),
                intOf(env, "BRIDGE_ABSENT_PASS_SECONDS", 30),
                intOf(env, "BRIDGE_ABSENT_CONCEDE_SECONDS", 300),
                intOf(env, "BRIDGE_RESULT_RETRY_MINUTES", 10),
                env.getOrDefault("EREGION_PLAY_PUBLIC_URL", "").trim(),
                env.getOrDefault("EREGION_PLAY_TUNNEL_METRICS", "").trim(),
                env.getOrDefault("EREGION_SITE_TUNNEL_METRICS", "").trim(),
                // A home PC: the XMage server idles at about 1 GB and every game adds a table and a session per seat.
                intOf(env, "BRIDGE_MAX_ROOMS", 8),
                intOf(env, "BRIDGE_MAX_ROOMS_PER_USER", 3),
                intOf(env, "BRIDGE_MAX_PENDING_PER_IP", 8),
                intOf(env, "BRIDGE_NUDGE_AWAY_SECONDS", 90),
                !"off".equalsIgnoreCase(env.getOrDefault("BRIDGE_FACE_ALIAS", "on").trim()));
    }

    /**
     * A secret from the environment, or from the file named by {@code <key>_FILE} (a Docker secret
     * mounted from the PC's secrets folder); the variable itself wins. Trailing whitespace and newlines in the file are dropped.
     */
    static String secret(Map<String, String> env, String key, String fallback) {
        String direct = env.get(key);
        if (direct != null && !direct.isBlank()) {
            return direct;
        }
        String file = env.get(key + "_FILE");
        if (file == null || file.isBlank()) {
            return fallback;
        }
        try {
            return java.nio.file.Files.readString(Path.of(file.trim())).strip();
        } catch (java.io.IOException e) {
            throw new IllegalArgumentException(key + "_FILE cannot be read: " + file, e);
        }
    }

    private static int intOf(Map<String, String> env, String key, int fallback) {
        String v = env.get(key);
        if (v == null || v.isBlank()) {
            return fallback;
        }
        try {
            return Integer.parseInt(v.trim());
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(key + " must be a number, got " + v);
        }
    }

    private static String trimSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
