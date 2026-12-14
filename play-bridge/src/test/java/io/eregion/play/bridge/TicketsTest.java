package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;

import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;

class TicketsTest {

    private static final String SECRET = "test-secret";
    private static final long NOW = 1_800_000_000L;

    private static JsonObject claims() {
        JsonObject c = new JsonObject();
        c.addProperty("iss", "eregion");
        c.addProperty("aud", "eregion-play-bridge");
        c.addProperty("sub", "user-1");
        c.addProperty("lobby", "ABCD1234");
        c.addProperty("seat", 2);
        c.addProperty("name", "Ana");
        c.addProperty("jti", "one");
        c.addProperty("iat", NOW);
        c.addProperty("exp", NOW + 60);
        return c;
    }

    @Test
    void aGoodTicketIsRead() throws Exception {
        Tickets.Ticket t = Tickets.verify(Tickets.sign(claims(), SECRET), SECRET, NOW);
        assertEquals("user-1", t.userId());
        assertEquals("ABCD1234", t.lobby());
        assertEquals(2, t.seat());
        assertEquals("Ana", t.name());
        assertEquals("one", t.jti());
        assertEquals(NOW + 60, t.exp());
    }

    @Test
    void anythingElseIsRejected() {
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(Tickets.sign(claims(), "other"), SECRET, NOW));
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(Tickets.sign(claims(), SECRET), SECRET, NOW + 61));
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify("garbage", SECRET, NOW));
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(null, SECRET, NOW));
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(Tickets.sign(claims(), SECRET), "", NOW));

        JsonObject wrongAud = claims();
        wrongAud.addProperty("aud", "eregion-site");
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(Tickets.sign(wrongAud, SECRET), SECRET, NOW));

        for (String missing : new String[]{"sub", "lobby", "seat", "jti", "exp", "aud"}) {
            JsonObject c = claims();
            c.remove(missing);
            assertThrows(Tickets.Rejected.class, () -> Tickets.verify(Tickets.sign(c, SECRET), SECRET, NOW), missing);
        }
    }

    @Test
    void unsignedAlgorithmIsRejected() {
        Base64.Encoder b64 = Base64.getUrlEncoder().withoutPadding();
        String token = b64.encodeToString("{\"alg\":\"none\",\"typ\":\"JWT\"}".getBytes())
                + "." + b64.encodeToString(claims().toString().getBytes()) + ".";
        assertThrows(Tickets.Rejected.class, () -> Tickets.verify(token, SECRET, NOW));
    }
}
