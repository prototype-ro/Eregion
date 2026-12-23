package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Pages from the site's current tunnel address may connect; the old address may not once the tunnel moves. */
class SiteOriginTest {

    @Test
    void withNothingSetEveryOriginIsAllowedAsBefore() {
        SiteOrigin open = new SiteOrigin("", "", new AddressAnnouncerTest.FakeNet());
        assertTrue(open.allows("https://anything.example"));
        assertTrue(open.allows(null));
    }

    @Test
    void fixedOriginsOnly() {
        SiteOrigin fixed = new SiteOrigin("https://a.example, https://b.example", "", new AddressAnnouncerTest.FakeNet());
        assertTrue(fixed.allows("https://b.example"));
        assertFalse(fixed.allows("https://c.example"));
        assertFalse(fixed.allows(null));
    }

    @Test
    void followsTheSiteTunnel() {
        AddressAnnouncerTest.FakeNet net = new AddressAnnouncerTest.FakeNet();
        net.hostname = "";
        SiteOrigin origins = new SiteOrigin("", "http://tunnel-site:20241/", net);
        origins.refresh();
        assertNull(origins.tunnel());
        assertFalse(origins.allows("https://site-one.trycloudflare.com"), "metrics set but no address yet: nobody");

        net.hostname = "site-one.trycloudflare.com";
        origins.refresh();
        assertEquals("http://tunnel-site:20241/quicktunnel", net.gets.get(net.gets.size() - 1));
        assertTrue(origins.allows("https://site-one.trycloudflare.com"));

        net.hostname = "site-two.trycloudflare.com";
        origins.refresh();
        assertTrue(origins.allows("https://site-two.trycloudflare.com"));
        assertFalse(origins.allows("https://site-one.trycloudflare.com"));

        net.metricsDown = true;
        origins.refresh();
        assertTrue(origins.allows("https://site-two.trycloudflare.com"), "metrics down: the last address stays");

        net.metricsDown = false;
        net.hostname = "evil.example";
        origins.refresh();
        assertFalse(origins.allows("https://evil.example"));
    }

    @Test
    void secretsComeFromTheVariableOrFromAFile(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        java.nio.file.Path file = dir.resolve("ticket");
        java.nio.file.Files.writeString(file, "from-the-file\r\n");
        assertEquals("from-the-file", Config.secret(java.util.Map.of("K_FILE", file.toString()), "K", ""));
        assertEquals("direct", Config.secret(java.util.Map.of("K", "direct", "K_FILE", file.toString()), "K", ""));
        assertEquals("fb", Config.secret(java.util.Map.of(), "K", "fb"));
        Config c = Config.fromEnv(java.util.Map.of("EREGION_PLAY_TICKET_SECRET_FILE", file.toString(), "EREGION_SITE_TUNNEL_METRICS", "http://tunnel-site:20241"), false);
        assertEquals("from-the-file", c.ticketSecret());
        assertEquals("http://tunnel-site:20241", c.siteTunnelMetrics());
    }
}
