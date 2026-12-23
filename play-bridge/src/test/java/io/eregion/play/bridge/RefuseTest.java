package io.eregion.play.bridge;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * A refused connection (page origin, ticket) reaches the browser as the error JSON and a 44xx close code, so the
 * page can say why, instead of a bare 1006 that reads as "the game server cannot be reached".
 */
class RefuseTest {

    private BridgeServer server;

    @AfterEach
    void stop() {
        if (server != null) {
            server.stop();
        }
    }

    /** {@code gapMs}: from the error message to the close frame. */
    private record Seen(String text, int code, String reason, long gapMs) {
    }

    private Seen connect(Map<String, String> env, String query, String origin) throws Exception {
        Config config = Config.fromEnv(Map.of("BRIDGE_PORT", "0", "BRIDGE_BIND", "127.0.0.1",
                "EREGION_PLAY_TICKET_SECRET", "test-secret-test-secret-test-secret"), false);
        SiteOrigin origins = new SiteOrigin(env.getOrDefault("BRIDGE_ALLOWED_ORIGIN", ""), "", new AddressAnnouncerTest.FakeNet());
        server = new BridgeServer(config, null, origins).start();
        StringBuilder text = new StringBuilder();
        long[] messageAt = {0};
        CompletableFuture<Seen> closed = new CompletableFuture<>();
        WebSocket.Builder b = HttpClient.newHttpClient().newWebSocketBuilder();
        if (origin != null) {
            b.header("Origin", origin);
        }
        b.buildAsync(URI.create("ws://127.0.0.1:" + server.port() + "/ws" + query), new WebSocket.Listener() {
            @Override
            public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
                text.append(data);
                messageAt[0] = System.nanoTime();
                ws.request(1);
                return null;
            }

            @Override
            public CompletionStage<?> onClose(WebSocket ws, int code, String reason) {
                closed.complete(new Seen(text.toString(), code, reason, (System.nanoTime() - messageAt[0]) / 1_000_000));
                return null;
            }

            @Override
            public void onError(WebSocket ws, Throwable error) {
                closed.complete(new Seen(text.toString(), 1006, String.valueOf(error), -1));
            }
        }).get(5, TimeUnit.SECONDS);
        return closed.get(5, TimeUnit.SECONDS);
    }

    @Test
    void aPageFromAnotherOriginIsToldWhy() throws Exception {
        Seen seen = connect(Map.of("BRIDGE_ALLOWED_ORIGIN", "https://site.example"), "?ticket=x", "https://elsewhere.example");
        assertEquals(4403, seen.code());
        assertEquals("origin_refused", seen.reason());
        assertTrue(seen.text().contains("\"code\":\"origin_refused\""), seen.text());
        assertTrue(seen.text().contains("This page may not open a game connection."), seen.text());
        // The close comes apart from the message: sent together, Node's WebSocket dropped both and reported 1006.
        assertTrue(seen.gapMs() >= BridgeServer.REFUSE_DELAY_MS, "close " + seen.gapMs() + " ms after the message");
    }

    @Test
    void aBadTicketIsToldWhy() throws Exception {
        Seen seen = connect(Map.of(), "?ticket=not-a-ticket", null);
        assertEquals(4401, seen.code());
        assertEquals("ticket_refused", seen.reason());
        assertTrue(seen.text().contains("\"code\":\"ticket_refused\""), seen.text());
    }

    @Test
    void noTicketIsToldWhy() throws Exception {
        Seen seen = connect(Map.of(), "", null);
        assertEquals(4401, seen.code());
        assertTrue(seen.text().contains("A ticket is needed."), seen.text());
    }
}
