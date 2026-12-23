package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SocialTest {

    static final class FakeClient implements Room.Client {
        final List<String> got = new ArrayList<>();
        int closedWith;

        @Override
        public void send(String json) {
            got.add(json);
        }

        @Override
        public void close(int code, String reason) {
            closedWith = code;
        }

        List<JsonObject> of(String t) {
            List<JsonObject> out = new ArrayList<>();
            for (String g : got) {
                JsonObject o = JsonParser.parseString(g).getAsJsonObject();
                if (o.get("t").getAsString().equals(t)) {
                    out.add(o);
                }
            }
            return out;
        }
    }

    static final class FakeHost implements Social.Host {
        final Map<String, FakeClient> seats = new LinkedHashMap<>();
        boolean over;
        String rematchCode = "NEWCODE1";
        final List<Runnable> posted = new ArrayList<>();

        FakeHost(int n) {
            for (int i = 0; i < n; i++) {
                seats.put(String.valueOf(i), new FakeClient());
            }
        }

        @Override public String code() { return "TEST"; }
        @Override public void toSeat(String seatId, String json) { seats.get(seatId).send(json); }
        @Override public List<String> seatIds() { return new ArrayList<>(seats.keySet()); }
        @Override public String seatName(String seatId) { return "P" + seatId; }
        @Override public boolean over() { return over; }
        @Override public String overJson() { return over ? "{\"t\":\"over\",\"winners\":[\"0\"]}" : null; }
        @Override public List<String> logs() { return List.of("{\"t\":\"log\",\"seq\":1,\"text\":\"Turn 1\"}"); }
        @Override public String rematchLobby() { return rematchCode; }
        @Override public synchronized void post(Runnable task) { posted.add(task); }

        synchronized void runPosted() {
            List<Runnable> now = new ArrayList<>(posted);
            posted.clear();
            now.forEach(Runnable::run);
        }
    }

    long now = 1_000_000;

    Social social(FakeHost host) {
        return new Social(host, () -> now);
    }

    static JsonObject msg(String json) {
        return JsonParser.parseString(json).getAsJsonObject();
    }

    @Test
    void cleansTextToOnePlainLine() {
        assertEquals("hello world", Social.cleanText("  hello \n\t world  "));
        assertEquals("ab", Social.cleanText("a​b"));              // zero-width space
        assertEquals("abc", Social.cleanText("a‮bc"));            // direction override
        assertEquals("<b>hi</b>", Social.cleanText("<b>hi</b>"));      // kept as text: never read as HTML
        assertEquals("", Social.cleanText(null));
        assertEquals("Spectator", Social.cleanName("  "));
        assertEquals(Social.NAME_MAX, Social.cleanName("x".repeat(100)).length());
    }

    @Test
    void playerChatReachesEverySeatAndSpectators() {
        FakeHost host = new FakeHost(3);
        Social s = social(host);
        FakeClient watcher = new FakeClient();
        s.watch(watcher, "Wally", "u9");
        s.fromSeat("1", msg("{\"t\":\"chat\",\"text\":\" good  luck \"}"));
        for (FakeClient c : host.seats.values()) {
            List<JsonObject> chat = c.of("chat");
            assertEquals(1, chat.size());
            assertEquals("good luck", chat.get(0).get("text").getAsString());
            assertEquals("1", chat.get(0).get("from").getAsString());
            assertEquals("P1", chat.get(0).get("name").getAsString());
        }
        assertEquals(1, watcher.of("chat").size());
    }

    @Test
    void spectatorChatStaysWithSpectatorsUnlessAPlayerListens() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient a = new FakeClient();
        FakeClient b = new FakeClient();
        s.watch(a, "A", "ua");
        s.watch(b, "B", "ub");
        s.fromSpectator(a, "{\"t\":\"chat\",\"text\":\"he has lethal\"}");
        assertEquals(1, b.of("chat").size());
        assertTrue(b.of("chat").get(0).get("spectator").getAsBoolean());
        assertTrue(b.of("chat").get(0).get("from").isJsonNull());
        assertEquals(0, host.seats.get("0").of("chat").size());
        assertEquals(0, host.seats.get("1").of("chat").size());

        s.fromSeat("0", msg("{\"t\":\"listen\",\"spectators\":true}"));
        now += 1000;
        s.fromSpectator(a, "{\"t\":\"chat\",\"text\":\"second\"}");
        assertEquals(1, host.seats.get("0").of("chat").size());
        assertEquals(0, host.seats.get("1").of("chat").size());
    }

    @Test
    void spectatorsCannotDoAnythingButChatAndResync() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient a = new FakeClient();
        s.watch(a, "A", "ua");
        s.fromSpectator(a, "{\"t\":\"rematch\",\"on\":true}");
        s.fromSpectator(a, "{\"t\":\"presence\",\"act\":{\"kind\":\"knock\"}}");
        s.fromSpectator(a, "not json");
        assertEquals(0, host.seats.get("0").of("rematch").size());
        assertEquals(0, host.seats.get("0").of("presence").size());
    }

    @Test
    void chatIsRateLimitedAndBounded() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient seat0 = host.seats.get("0");
        s.fromSeat("0", msg("{\"t\":\"chat\",\"text\":\"one\"}"));
        s.fromSeat("0", msg("{\"t\":\"chat\",\"text\":\"too fast\"}"));
        assertEquals("slow", seat0.of("chatRefused").get(0).get("reason").getAsString());
        for (int i = 0; i < 6; i++) {
            now += 400;
            s.fromSeat("0", msg("{\"t\":\"chat\",\"text\":\"n" + i + "\"}"));
        }
        // five in ten seconds, then refused
        assertEquals(Social.CHAT_BURST, seat0.of("chat").size());
        now += Social.CHAT_BURST_MS;
        s.fromSeat("0", msg("{\"t\":\"chat\",\"text\":\"later\"}"));
        assertEquals(Social.CHAT_BURST + 1, seat0.of("chat").size());

        now += 1000;
        s.fromSeat("1", msg("{\"t\":\"chat\",\"text\":\"" + "x".repeat(Social.CHAT_MAX_CHARS + 1) + "\"}"));
        assertEquals("long", host.seats.get("1").of("chatRefused").get(0).get("reason").getAsString());
        s.fromSeat("1", msg("{\"t\":\"chat\",\"text\":\"   \"}"));
        assertEquals("empty", host.seats.get("1").of("chatRefused").get(1).get("reason").getAsString());
    }

    @Test
    void lateBrowsersGetTheTalkTheyMayRead() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient a = new FakeClient();
        s.watch(a, "A", "ua");
        s.fromSeat("0", msg("{\"t\":\"chat\",\"text\":\"hi all\"}"));
        now += 1000;
        s.fromSpectator(a, "{\"t\":\"chat\",\"text\":\"spectator words\"}");
        host.seats.get("1").got.clear();
        s.attached("1");
        assertEquals(1, host.seats.get("1").of("chat").size());          // not the spectator's line
        assertEquals(1, host.seats.get("1").of("spectators").get(0).getAsJsonArray("names").size());

        FakeClient late = new FakeClient();
        s.watch(late, "Late", "ul");
        assertEquals(2, late.of("chat").size());
        assertEquals("hello", late.of("hello").get(0).get("t").getAsString());
        assertTrue(late.of("hello").get(0).get("you").isJsonNull());
        assertEquals(1, late.of("log").size());
    }

    @Test
    void publicStateHidesHandsFaceDownCardsAndPlayability() {
        String state = """
                {"stage":"playing","turn":3,"stack":[{"id":"s1","name":"Bolt","faceDown":false,"canAct":true}],
                 "seats":[
                  {"id":"0","handCount":2,"hand":[{"id":"h1","name":"Secret"},{"id":"h2","name":"Other"}],
                   "battlefield":[{"id":"b1","name":"Morph Guy","faceDown":true,"typeLine":"Creature","manaCost":"{3}","rulesText":"x",
                                    "power":"5","toughness":"5","image":{"normal":"u"},"otherFace":{"name":"x"},"canAct":true,
                                    "actions":[{"key":"k","label":"Turn face up"}]},
                                  {"id":"b2","name":"Forest","faceDown":false,"canAct":true,"actions":[{"key":"m","label":"Add G"}]}],
                   "graveyard":[],"exile":[{"id":"e1","name":"Foretold","faceDown":true,"canAct":false}],"command":[]},
                  {"id":"1","handCount":7,"hand":null,"battlefield":[],"graveyard":[],"exile":[],"command":[]}]}""";
        JsonObject out = Social.publicState(msg(state));
        String text = out.toString();
        assertFalse(text.contains("Secret"));
        assertFalse(text.contains("Morph Guy"));
        assertFalse(text.contains("Foretold"));
        assertFalse(text.contains("Turn face up"));
        assertFalse(text.contains("\"canAct\":true"));
        assertTrue(out.getAsJsonArray("seats").get(0).getAsJsonObject().get("hand").isJsonNull());
        assertEquals(2, out.getAsJsonArray("seats").get(0).getAsJsonObject().get("handCount").getAsInt());
        assertTrue(text.contains("Forest"));
        assertTrue(text.contains("Bolt"));
    }

    @Test
    void spectatorsGetPublicStatesFromOneSeatAtATime() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient a = new FakeClient();
        s.watch(a, "A", "ua");
        String st0 = "{\"stage\":\"playing\",\"turn\":1,\"stack\":[],\"seats\":[{\"id\":\"0\",\"hand\":[{\"id\":\"h\",\"name\":\"Hidden\"}]}]}";
        s.stateSent("0", st0);
        assertEquals(1, a.of("state").size());
        assertEquals(1, a.of("prompt").size());
        assertFalse(a.got.toString().contains("Hidden"));
        // the same public state from the other seat is not sent again, and the other seat is not taken while 0 is busy
        s.stateSent("1", st0.replace("Hidden", "Other"));
        assertEquals(1, a.of("state").size());
        s.stateSent("0", st0.replace("\"turn\":1", "\"turn\":2"));
        assertEquals(2, a.of("state").size());
        assertEquals(2, a.of("state").get(1).get("seq").getAsLong());
        // the usual seat went quiet: the other seat's states are taken
        now += Social.SOURCE_QUIET_MS + 1;
        s.stateSent("1", st0.replace("\"turn\":1", "\"turn\":3"));
        assertEquals(3, a.of("state").size());
    }

    @Test
    void rematchNeedsEverySeatAndOnlyAfterTheGame() throws Exception {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        FakeClient a = new FakeClient();
        s.watch(a, "A", "ua");
        s.fromSeat("0", msg("{\"t\":\"rematch\",\"on\":true}"));
        assertEquals(0, host.seats.get("0").of("rematch").size());      // game not over: ignored

        host.over = true;
        s.fromSeat("0", msg("{\"t\":\"rematch\",\"on\":true}"));
        JsonObject open = host.seats.get("1").of("rematch").get(0);
        assertEquals("open", open.get("status").getAsString());
        assertEquals(1, open.getAsJsonArray("votes").size());
        assertEquals(2, open.getAsJsonArray("needed").size());
        assertEquals(1, a.of("rematch").size());

        s.fromSeat("1", msg("{\"t\":\"rematch\",\"on\":true}"));
        assertEquals("starting", host.seats.get("1").of("rematch").get(1).get("status").getAsString());
        for (int i = 0; i < 100 && host.posted.isEmpty(); i++) {
            Thread.sleep(10);
        }
        host.runPosted();
        JsonObject ready = host.seats.get("0").of("rematch").get(2);
        assertEquals("ready", ready.get("status").getAsString());
        assertEquals("NEWCODE1", ready.get("room").getAsString());
        assertEquals("NEWCODE1", a.of("rematch").get(2).get("room").getAsString());

        // a late browser learns where the rematch is
        FakeClient late = new FakeClient();
        s.watch(late, "L", "ul");
        assertEquals("ready", late.of("rematch").get(0).get("status").getAsString());
    }

    @Test
    void rematchFailureClearsTheVote() {
        FakeHost host = new FakeHost(2);
        host.over = true;
        Social s = social(host);
        s.fromSeat("0", msg("{\"t\":\"rematch\",\"on\":true}"));
        s.fromSeat("0", msg("{\"t\":\"rematch\",\"on\":false}"));
        assertEquals("idle", host.seats.get("1").of("rematch").get(1).get("status").getAsString());
        s.rematchMade(null, new RuntimeException("down"));
        JsonObject failed = host.seats.get("1").of("rematch").get(2);
        assertEquals("failed", failed.get("status").getAsString());
        assertEquals(0, failed.getAsJsonArray("votes").size());
    }

    @Test
    void spectatorCountIsCappedAndListedForEveryone() {
        FakeHost host = new FakeHost(2);
        Social s = social(host);
        for (int i = 0; i < Social.SPECTATORS_MAX; i++) {
            s.watch(new FakeClient(), "S" + i, "u" + i);
        }
        FakeClient extra = new FakeClient();
        s.watch(extra, "Extra", "ux");
        assertEquals(4429, extra.closedWith);
        assertEquals(Social.SPECTATORS_MAX, s.spectatorCount());
        List<JsonObject> lists = host.seats.get("0").of("spectators");
        assertEquals(Social.SPECTATORS_MAX, lists.get(lists.size() - 1).getAsJsonArray("names").size());
        s.closeAll(1000, "bye");
        assertEquals(0, s.spectatorCount());
    }

    @Test
    void watchTicketsHaveNoSeat() throws Exception {
        String secret = "x".repeat(40);
        JsonObject claims = new JsonObject();
        claims.addProperty("sub", "user");
        claims.addProperty("lobby", "ABCDEFGH");
        claims.addProperty("seat", -1);
        claims.addProperty("watch", true);
        claims.addProperty("name", "Viewer");
        claims.addProperty("aud", Tickets.AUDIENCE);
        claims.addProperty("jti", "j1");
        claims.addProperty("exp", 2_000_000_000L);
        Tickets.Ticket t = Tickets.verify(Tickets.sign(claims, secret), secret, 1_000);
        assertTrue(t.watch());
        assertEquals(-1, t.seat());
        claims.addProperty("watch", false);
        try {
            Tickets.verify(Tickets.sign(claims, secret), secret, 1_000);
            throw new AssertionError("a seat ticket with seat -1 was taken");
        } catch (Tickets.Rejected expected) {
            // seat -1 without watch is refused
        }
        claims.addProperty("watch", true);
        claims.addProperty("seat", 0);
        try {
            Tickets.verify(Tickets.sign(claims, secret), secret, 1_000);
            throw new AssertionError("a watch ticket with a seat was taken");
        } catch (Tickets.Rejected expected) {
            // a watch ticket names no seat
        }
    }

    @Test
    void devRematchCodesCount() throws Exception {
        java.nio.file.Path dir = java.nio.file.Files.createTempDirectory("social");
        LobbySource.Dev dev = new LobbySource.Dev(dir);
        assertEquals("dev-abc-r1", dev.rematch("dev-abc"));
        assertEquals("dev-abc-r2", dev.rematch("dev-abc-r1"));
        java.nio.file.Files.writeString(dir.resolve("dev-x.json"), "{\"code\":\"dev-x\",\"seats\":[]}");
        assertEquals("dev-x-r1", dev.rematch("dev-x"));
        assertTrue(java.nio.file.Files.readString(dir.resolve("dev-x-r1.json")).contains("dev-x-r1"));
    }
}
