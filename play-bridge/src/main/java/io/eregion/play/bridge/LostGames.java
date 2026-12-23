package io.eregion.play.bridge;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Games that began and whose room is gone. A room lives in memory: after the engine was lost, after an idle close or
 * after the bridge restarted, the site still calls the lobby started and a returning table's ticket is good, and the
 * bridge used to open a new room and deal a new game without a word. A lobby whose game had already begun gets
 * {@code game_lost} instead.
 *
 * Two things say a game had begun. This bridge remembers the lobbies whose game it started (for a day; lost with a
 * restart). And the site may say so in the lobby it serves the bridge ({@code gameBegunAt}, set when the bridge
 * reports {@code POST /api/play/bridge/lobbies/{code}/begun}): that survives a restart. Without the site's field the
 * bridge cannot tell a first attach from a lost room after its own restart, and deals a game as before.
 */
final class LostGames {

    static final String ERROR = "game_lost";
    static final String MESSAGE = "This game is no longer on the game server and cannot be picked up again. "
            + "Start a new game from a new lobby.";
    private static final long KEEP_MS = 24 * 60 * 60_000L;
    private static final int KEEP_MAX = 5_000;

    private final Map<String, Long> begun = new ConcurrentHashMap<>();

    /** A room started its game. */
    void begun(String code, long nowMs) {
        if (begun.size() >= KEEP_MAX) {
            begun.values().removeIf(at -> nowMs - at > KEEP_MS);
        }
        if (begun.size() < KEEP_MAX) {
            begun.put(code, nowMs);
        }
    }

    boolean begunHere(String code, long nowMs) {
        Long at = begun.get(code);
        if (at != null && nowMs - at > KEEP_MS) {
            begun.remove(code);
            return false;
        }
        return at != null;
    }

    /**
     * Whether a new room for a lobby must refuse to deal: the game began here before, or the site says it began.
     *
     * @param gameBegunAt the lobby's {@code gameBegunAt} as the site sent it; null or blank when it sent none
     */
    static boolean lost(boolean begunHere, String gameBegunAt) {
        return begunHere || (gameBegunAt != null && !gameBegunAt.isBlank());
    }

    // ------------------------------------------------------------------ telling the site, with retries

    /** Pauses before the second, third... try of telling the site that a game began: five tries in a minute. */
    private static final long[] BEGUN_RETRY_MS = {3_000, 7_000, 15_000, 35_000};
    /** How often the site is told at most. */
    static final int BEGUN_TRIES = BEGUN_RETRY_MS.length + 1;

    /**
     * How long to wait before telling the site again.
     *
     * @param triesMade tries that have failed so far (1 after the first)
     * @return the pause in milliseconds, or -1 when no further try is made
     */
    static long begunRetryInMs(int triesMade) {
        return triesMade >= 1 && triesMade <= BEGUN_RETRY_MS.length ? BEGUN_RETRY_MS[triesMade - 1] : -1;
    }

    /** A site that answered no (it does not know the call, the secret is wrong) is not asked again. */
    static boolean begunTryAgain(Throwable failure) {
        return !(failure instanceof LobbySource.Refused);
    }

    /**
     * Tells the site that the lobby's game began, again after each pause of the schedule while it fails. Never
     * blocks the caller: every try runs on the common pool, every pause on its timer.
     */
    static void tellSite(LobbySource source, String code) {
        tellSite(source, code, 1);
    }

    private static void tellSite(LobbySource source, String code, int attempt) {
        java.util.concurrent.CompletableFuture.runAsync(() -> {
            try {
                source.begun(code);
                if (attempt > 1) {
                    System.out.println("[room " + code + "] the site noted that the game began, on try " + attempt);
                }
            } catch (Exception e) {
                long pause = begunTryAgain(e) ? begunRetryInMs(attempt) : -1;
                if (pause < 0) {
                    System.out.println("[room " + code + "] the site did not note that the game began (" + e.getMessage()
                            + (attempt > 1 ? ", " + attempt + " tries" : "")
                            + "): after a bridge restart this lobby would be dealt a new game");
                    return;
                }
                System.out.println("[room " + code + "] the site did not note that the game began (try " + attempt + ": "
                        + e.getMessage() + "); again in " + pause / 1000 + " s");
                java.util.concurrent.CompletableFuture.delayedExecutor(pause, java.util.concurrent.TimeUnit.MILLISECONDS)
                        .execute(() -> tellSite(source, code, attempt + 1));
            }
        });
    }
}
