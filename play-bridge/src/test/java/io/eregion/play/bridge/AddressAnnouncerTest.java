package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The bridge tells the API where browsers reach it, again when the tunnel moves, and keeps trying while the API is down. */
class AddressAnnouncerTest {

    /** A network the test scripts: what cloudflared says, what the API answers, and what was sent. */
    static final class FakeNet implements AddressAnnouncer.Net {
        String hostname = "abc-def.trycloudflare.com";
        boolean metricsDown;
        int apiStatus = 200;
        boolean apiDown;
        final List<String> gets = new ArrayList<>();
        final List<String> puts = new ArrayList<>();

        @Override
        public String get(String url) throws IOException {
            gets.add(url);
            if (metricsDown) {
                throw new IOException("connection refused");
            }
            return "{\"hostname\":\"" + hostname + "\"}";
        }

        @Override
        public int put(String url, String json) throws IOException {
            if (apiDown) {
                throw new IOException("connection refused");
            }
            puts.add(url + " " + json);
            return apiStatus;
        }
    }

    private static final Instant T0 = Instant.parse("2026-12-15T12:00:00Z");

    @Test
    void readsTheQuickTunnelHostnameFromCloudflaredMetrics() {
        assertEquals("https://abc-def.trycloudflare.com", AddressAnnouncer.parseQuickTunnel("{\"hostname\":\"abc-def.trycloudflare.com\"}"));
        assertEquals("https://abc.trycloudflare.com", AddressAnnouncer.parseQuickTunnel("{\"hostname\":\"https://ABC.trycloudflare.com/\"}"));
        assertNull(AddressAnnouncer.parseQuickTunnel("{\"hostname\":\"\"}"), "no tunnel yet");
        assertNull(AddressAnnouncer.parseQuickTunnel("{}"));
        assertThrows(RuntimeException.class, () -> AddressAnnouncer.parseQuickTunnel("<html>"));
    }

    @Test
    void announcesOnStartThenOnlyWhenTheTunnelMovesOrTheHeartbeatIsDue() {
        FakeNet net = new FakeNet();
        AddressAnnouncer announcer = new AddressAnnouncer("https://api.example", null, "http://cloudflared:20241/", net);

        assertEquals(AddressAnnouncer.POLL, announcer.step(T0));
        assertEquals(List.of("http://cloudflared:20241/quicktunnel"), net.gets);
        assertEquals(List.of("https://api.example/api/play/bridge/address {\"url\":\"https://abc-def.trycloudflare.com\"}"), net.puts);

        // The same address a poll later: nothing sent.
        announcer.step(T0.plusSeconds(15));
        assertEquals(1, net.puts.size());

        // cloudflared restarted with a new address: sent at the next poll, no bridge restart.
        net.hostname = "new-name.trycloudflare.com";
        announcer.step(T0.plusSeconds(30));
        assertEquals(2, net.puts.size());
        assertTrue(net.puts.get(1).endsWith("{\"url\":\"https://new-name.trycloudflare.com\"}"));

        // Five minutes on, the same address again as a heartbeat.
        announcer.step(T0.plusSeconds(30).plus(AddressAnnouncer.HEARTBEAT));
        assertEquals(3, net.puts.size());
    }

    @Test
    void retriesWithGrowingWaitsWhileTheApiIsDownAndRecovers() {
        FakeNet net = new FakeNet();
        net.apiDown = true;
        AddressAnnouncer announcer = new AddressAnnouncer("https://api.example", "https://fixed.trycloudflare.com", null, net);

        assertEquals(Duration.ofSeconds(5), announcer.step(T0));
        assertEquals(Duration.ofSeconds(10), announcer.step(T0.plusSeconds(5)));
        assertEquals(Duration.ofSeconds(20), announcer.step(T0.plusSeconds(15)));
        Duration wait = Duration.ZERO;
        for (int i = 0; i < 10; i++) {
            wait = announcer.step(T0.plusSeconds(60 + i));
        }
        assertEquals(AddressAnnouncer.HEARTBEAT, wait, "never waits longer than the heartbeat");
        assertNull(announcer.announced());
        assertTrue(net.gets.isEmpty(), "a fixed address never asks cloudflared");

        net.apiDown = false;
        assertEquals(AddressAnnouncer.HEARTBEAT, announcer.step(T0.plusSeconds(600)));
        assertEquals("https://fixed.trycloudflare.com", announcer.announced());
        assertEquals(1, net.puts.size());

        // A refusal (wrong secret) is retried too, and the address is not counted as announced again.
        net.apiStatus = 404;
        assertEquals(Duration.ofSeconds(5), announcer.step(T0.plusSeconds(600).plus(AddressAnnouncer.HEARTBEAT)));
    }

    @Test
    void waitsForCloudflaredBeforeAnnouncingAnything() {
        FakeNet net = new FakeNet();
        net.metricsDown = true;
        AddressAnnouncer announcer = new AddressAnnouncer("https://api.example", "", "http://host.docker.internal:20241", net);

        assertEquals(Duration.ofSeconds(5), announcer.step(T0));
        net.metricsDown = false;
        net.hostname = "";
        assertEquals(Duration.ofSeconds(10), announcer.step(T0.plusSeconds(5)), "no tunnel address yet");
        assertTrue(net.puts.isEmpty());
        net.hostname = "ready.trycloudflare.com";
        assertEquals(AddressAnnouncer.POLL, announcer.step(T0.plusSeconds(15)));
        assertEquals("https://ready.trycloudflare.com", announcer.announced());
    }

    @Test
    void nothingRunsWithoutEitherSetting() {
        assertNull(AddressAnnouncer.from(Config.fromEnv(Map.of(), false)));
        assertNotNull(AddressAnnouncer.from(Config.fromEnv(Map.of("EREGION_PLAY_PUBLIC_URL", "https://x.trycloudflare.com"), false)));
        assertNotNull(AddressAnnouncer.from(Config.fromEnv(Map.of("EREGION_PLAY_TUNNEL_METRICS", "http://cloudflared:20241"), false)));
    }
}
