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
        int resultRetryMinutes) {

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
                env.getOrDefault("EREGION_PLAY_BRIDGE_SECRET", env.getOrDefault("EREGION_BRIDGE_SECRET", "")),
                env.getOrDefault("EREGION_PLAY_TICKET_SECRET", ""),
                dev,
                Path.of(env.getOrDefault("BRIDGE_DEV_DECKS", "dev-decks")),
                intOf(env, "BRIDGE_IDLE_MINUTES", 30),
                "true".equalsIgnoreCase(env.get("BRIDGE_STOP_AT_OPPONENT_END_STEP")),
                env.getOrDefault("BRIDGE_ALLOWED_ORIGIN", ""),
                env.getOrDefault("BRIDGE_BIND", dev ? "127.0.0.1" : "0.0.0.0").trim(),
                intOf(env, "BRIDGE_ABSENT_PASS_SECONDS", 30),
                intOf(env, "BRIDGE_ABSENT_CONCEDE_SECONDS", 300),
                intOf(env, "BRIDGE_RESULT_RETRY_MINUTES", 10));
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
