package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

import static org.junit.jupiter.api.Assertions.*;

/** Manual mode on the bridge: what is offered to whom, what is refused, who is asked, and the wire to the engine. */
class ManualTest {

    static final String HAND_0 = "00000000-0000-0000-0000-00000000000a";
    static final String FIELD_0 = "00000000-0000-0000-0000-00000000000b";
    static final String FIELD_1 = "00000000-0000-0000-0000-00000000000c";
    static final String FACEDOWN_1 = "00000000-0000-0000-0000-00000000000d";
    static final String GRAVE_1 = "00000000-0000-0000-0000-00000000000e";
    static final String DFC_0 = "00000000-0000-0000-0000-00000000000f";

    static final Function<String, UUID> IDS = id -> switch (id) {
        case "0" -> UUID.fromString("10000000-0000-0000-0000-000000000000");
        case "1" -> UUID.fromString("10000000-0000-0000-0000-000000000001");
        case "2" -> UUID.fromString("10000000-0000-0000-0000-000000000002");
        default -> {
            try {
                yield UUID.fromString(id);
            } catch (IllegalArgumentException e) {
                yield null;
            }
        }
    };

    /** Seat 0's view of a three-seat game: its hand, a creature each, seat 1's face-down creature and graveyard. */
    static JsonObject state() {
        return JsonParser.parseString("""
                {"stage":"playing","turn":3,"seats":[
                 {"id":"0","name":"Rodrigo","life":40,"lost":false,
                  "hand":[{"id":"%s","kind":"card","name":"Sol Ring","owner":"0","controller":"0","faceDown":false}],
                  "battlefield":[
                    {"id":"%s","kind":"card","name":"Llanowar Elves","owner":"0","controller":"0","tapped":false,"faceDown":false},
                    {"id":"%s","kind":"card","name":"Kessig Prowler","owner":"0","controller":"0","tapped":true,"faceDown":false,"otherFace":{}}],
                  "graveyard":[],"exile":[],"command":[]},
                 {"id":"1","name":"Ana","life":40,"lost":false,"hand":null,
                  "battlefield":[
                    {"id":"%s","kind":"card","name":"Grizzly Bears","owner":"1","controller":"1","tapped":false,"faceDown":false},
                    {"id":"%s","kind":"card","name":"","owner":"1","controller":"1","tapped":false,"faceDown":true}],
                  "graveyard":[{"id":"%s","kind":"card","name":"Doom Blade","owner":"1","controller":"1","faceDown":false}],
                  "exile":[],"command":[]},
                 {"id":"2","name":"Bia","life":40,"lost":false,"hand":null,"battlefield":[],"graveyard":[],"exile":[],"command":[]}
                ],"stack":[]}
                """.formatted(HAND_0, FIELD_0, DFC_0, FIELD_1, FACEDOWN_1, GRAVE_1)).getAsJsonObject();
    }

    static JsonObject annotated(Manual.Level level) {
        JsonObject s = state();
        Manual.annotate(s, "0", level, new Manual.Facts(Set.of(DFC_0), Set.of()));
        return s;
    }

    static List<String> keys(JsonObject state, String id) {
        for (var seat : state.getAsJsonArray("seats")) {
            for (String z : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                var zone = seat.getAsJsonObject().get(z);
                if (zone == null || !zone.isJsonArray()) {
                    continue;
                }
                for (var o : zone.getAsJsonArray()) {
                    if (id.equals(o.getAsJsonObject().get("id").getAsString())) {
                        JsonArray a = o.getAsJsonObject().getAsJsonArray("manual");
                        return a == null ? List.of() : a.asList().stream().map(e -> e.getAsString()).toList();
                    }
                }
            }
        }
        throw new AssertionError("no object " + id);
    }

    static JsonObject action(String json) {
        return JsonParser.parseString(json).getAsJsonObject();
    }

    static Manual.Plan plan(Manual.Level level, String json) throws Manual.Refusal {
        return Manual.plan(action(json), annotated(level), "0", level, IDS);
    }

    @Test
    void levelsReadLeniently() {
        assertEquals(Manual.Level.STRICT, Manual.Level.of(null));
        assertEquals(Manual.Level.STRICT, Manual.Level.of("nonsense"));
        assertEquals(Manual.Level.RELAXED, Manual.Level.of(" Relaxed "));
        assertEquals(Manual.Level.FREE, Manual.Level.of("free"));
    }

    @Test
    void strictAddsNothingAndRefusesAllButDice() throws Exception {
        JsonObject s = annotated(Manual.Level.STRICT);
        assertEquals("{\"level\":\"strict\",\"ask\":false}", s.get("manual").toString(), "strict: the level only");
        s.remove("manual");
        assertEquals(state(), s, "strict adds nothing else: no seat or object keys");
        Manual.Refusal r = assertThrows(Manual.Refusal.class, () -> plan(Manual.Level.STRICT,
                "{\"kind\":\"move\",\"object\":\"" + HAND_0 + "\",\"to\":\"graveyard\"}"));
        assertTrue(r.getMessage().contains("rules only"));
        Manual.Plan dice = plan(Manual.Level.STRICT, "{\"kind\":\"roll\",\"sides\":20,\"count\":2}");
        assertNull(dice.engineKind());
        assertEquals("20", dice.engineArgs().get("sides"));
    }

    @Test
    void offersFollowWhoseThingsTheyAre() {
        JsonObject s = annotated(Manual.Level.RELAXED);
        assertEquals("relaxed", s.getAsJsonObject("manual").get("level").getAsString());
        assertTrue(s.getAsJsonObject("manual").get("ask").getAsBoolean());
        assertTrue(keys(s, HAND_0).containsAll(List.of("toBattlefield", "toGraveyard", "toLibraryTop", "reveal")));
        List<String> mine = keys(s, FIELD_0);
        assertTrue(mine.containsAll(List.of("tap", "counters", "toHand", "pt", "control", "tokenCopy", "faceDown")));
        assertFalse(mine.contains("transform"), "only cards the engine says can transform");
        List<String> dfc = keys(s, DFC_0);
        assertTrue(dfc.contains("untap") && dfc.contains("transform"));
        assertFalse(dfc.contains("faceDown"), "a double-faced card is never turned face down");
        List<String> theirs = keys(s, FIELD_1);
        assertTrue(theirs.contains("toHand") && !theirs.contains("faceDown"), "only the controller turns a card face down");
        assertEquals(List.of("tap", "counters"), keys(s, FACEDOWN_1), "another player's hidden card: tap and counters only");
        assertTrue(keys(s, GRAVE_1).contains("toHand"));
        JsonObject me = s.getAsJsonArray("seats").get(0).getAsJsonObject();
        JsonObject ana = s.getAsJsonArray("seats").get(1).getAsJsonObject();
        assertTrue(me.getAsJsonArray("manual").asList().stream().anyMatch(e -> e.getAsString().equals("draw")));
        assertEquals("[\"life\",\"counters\"]", ana.getAsJsonArray("manual").toString());
    }

    /**
     * Changing a face by hand, per kind of card and zone. The engine's view decides (Facts): a transforming card and a
     * modal card with two permanent faces can transform on the battlefield, a flip card can flip there. In hand no
     * card has a face to change; a modal card whose front is a spell is put onto the battlefield and the engine
     * extension enters its back (play-engine-ext, ManualFaceCheck).
     */
    @Test
    void faceActionsFollowTheEngineAndTheZone() throws Exception {
        String delverHand = "00000000-0000-0000-0000-0000000000a1";
        String pathwayHand = "00000000-0000-0000-0000-0000000000a2";
        String smashingHand = "00000000-0000-0000-0000-0000000000a3";
        String pathway = "00000000-0000-0000-0000-0000000000b1";
        String flipper = "00000000-0000-0000-0000-0000000000b2";
        String landSide = "00000000-0000-0000-0000-0000000000b3";
        String morph = "00000000-0000-0000-0000-0000000000b4";
        JsonObject s = JsonParser.parseString("""
                {"stage":"playing","turn":3,"seats":[
                 {"id":"0","name":"Rodrigo","life":40,"lost":false,
                  "hand":[
                    {"id":"%s","kind":"card","name":"Delver of Secrets","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Insectile Aberration"}},
                    {"id":"%s","kind":"card","name":"Brightclimb Pathway","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Grimclimb Pathway"}},
                    {"id":"%s","kind":"card","name":"Shatterskull Smashing","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Shatterskull, the Hammer Pass"}}],
                  "battlefield":[
                    {"id":"%s","kind":"card","name":"Brightclimb Pathway","owner":"0","controller":"0","tapped":false,"faceDown":false,"otherFace":{"name":"Grimclimb Pathway"}},
                    {"id":"%s","kind":"card","name":"Nezumi Graverobber","owner":"0","controller":"0","tapped":false,"faceDown":false},
                    {"id":"%s","kind":"card","name":"Shatterskull, the Hammer Pass","owner":"0","controller":"0","tapped":false,"faceDown":false},
                    {"id":"%s","kind":"card","name":"Delver of Secrets","owner":"0","controller":"0","tapped":false,"faceDown":true}],
                  "graveyard":[],"exile":[],"command":[]},
                 {"id":"1","name":"Ana","life":40,"lost":false,"hand":null,"battlefield":[],"graveyard":[],"exile":[],"command":[]}
                ],"stack":[]}
                """.formatted(delverHand, pathwayHand, smashingHand, pathway, flipper, landSide, morph)).getAsJsonObject();
        // What the engine's view says: every two-faced card "can transform" in hand too, and so does a face-down one.
        Manual.Facts facts = new Manual.Facts(Set.of(delverHand, pathwayHand, smashingHand, pathway, morph), Set.of(flipper));
        Manual.annotate(s, "0", Manual.Level.FREE, facts);

        for (String inHand : new String[]{delverHand, pathwayHand, smashingHand}) {
            List<String> keys = keys(s, inHand);
            assertTrue(keys.contains("toBattlefield"), "a two-faced card in hand is put onto the battlefield like any other");
            for (String face : new String[]{"transform", "flip", "faceDown", "faceUp"}) {
                assertFalse(keys.contains(face), "a card in hand has no face on the table to change: " + face);
            }
            assertThrows(Manual.Refusal.class, () -> Manual.plan(action("{\"kind\":\"transform\",\"object\":\"" + inHand + "\"}"), s, "0", Manual.Level.FREE, IDS));
        }
        List<String> modal = keys(s, pathway);
        assertTrue(modal.contains("transform"), "a modal card the engine can turn over offers transform");
        assertFalse(modal.contains("faceDown") || modal.contains("flip"), "and is neither flipped nor turned face down");
        Manual.Plan turn = Manual.plan(action("{\"kind\":\"transform\",\"object\":\"" + pathway + "\"}"), s, "0", Manual.Level.FREE, IDS);
        assertEquals("transform", turn.engineKind());
        assertEquals(Map.of("object", pathway), turn.engineArgs());
        assertEquals("transform Brightclimb Pathway", turn.text());

        List<String> flip = keys(s, flipper);
        assertTrue(flip.contains("flip") && !flip.contains("transform"), "a flip card flips, it does not transform");
        assertEquals("flip", Manual.plan(action("{\"kind\":\"flip\",\"object\":\"" + flipper + "\"}"), s, "0", Manual.Level.FREE, IDS).engineKind());

        List<String> land = keys(s, landSide);
        assertFalse(land.contains("transform") || land.contains("flip"), "a back face whose front is a spell has nothing to turn to");
        List<String> down = keys(s, morph);
        assertTrue(down.contains("faceUp") && !down.contains("transform"), "a face-down permanent is turned up, never transformed");
    }

    @Test
    void aTwoFacedCardMayEnterAsItsBack() throws Exception {
        String delver = "00000000-0000-0000-0000-0000000000c1";
        String grave = "00000000-0000-0000-0000-0000000000c2";
        String exiled = "00000000-0000-0000-0000-0000000000c3";
        String commander = "00000000-0000-0000-0000-0000000000c4";
        String hidden = "00000000-0000-0000-0000-0000000000c5";
        String adventure = "00000000-0000-0000-0000-0000000000c6";
        String plain = "00000000-0000-0000-0000-0000000000c7";
        JsonObject s = JsonParser.parseString("""
                {"stage":"playing","turn":3,"seats":[
                 {"id":"0","name":"Rodrigo","life":40,"lost":false,
                  "hand":[
                    {"id":"%s","kind":"card","name":"Delver of Secrets","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Insectile Aberration","typeLine":"Creature — Human Insect"}},
                    {"id":"%s","kind":"card","name":"Bonecrusher Giant","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Stomp","typeLine":"Instant — Adventure"}},
                    {"id":"%s","kind":"card","name":"Sol Ring","owner":"0","controller":"0","faceDown":false}],
                  "battlefield":[],
                  "graveyard":[{"id":"%s","kind":"card","name":"Brightclimb Pathway","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Grimclimb Pathway","typeLine":"Land"}}],
                  "exile":[
                    {"id":"%s","kind":"card","name":"Delver of Secrets","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"Insectile Aberration"}},
                    {"id":"%s","kind":"card","name":"Delver of Secrets","owner":"0","controller":"0","faceDown":true,"otherFace":{"name":"Insectile Aberration"}}],
                  "command":[{"id":"%s","kind":"card","name":"Esika, God of the Tree","owner":"0","controller":"0","faceDown":false,"otherFace":{"name":"The Prismatic Bridge","typeLine":"Legendary Enchantment"}}]}
                ],"stack":[]}
                """.formatted(delver, adventure, plain, grave, exiled, hidden, commander)).getAsJsonObject();
        Manual.annotate(s, "0", Manual.Level.RELAXED, Manual.Facts.NONE);

        for (String id : new String[]{delver, grave, exiled, commander}) {
            List<String> keys = keys(s, id);
            assertEquals(keys.indexOf("toBattlefield") + 1, keys.indexOf("toBattlefieldBack"), "offered beside toBattlefield: " + id);
        }
        for (String id : new String[]{plain, hidden, adventure}) {
            assertFalse(keys(s, id).contains("toBattlefieldBack"), "no back face to put there: " + id);
        }

        String move = "{\"kind\":\"move\",\"object\":\"%s\",\"to\":\"battlefield\",\"back\":true}";
        Manual.Plan p = Manual.plan(action(move.formatted(delver)), s, "0", Manual.Level.RELAXED, IDS);
        assertEquals(Map.of("object", delver, "to", "battlefield", "tapped", "false", "faceDown", "false", "back", "true"), p.engineArgs());
        assertEquals("move Delver of Secrets from Rodrigo's hand to the battlefield as Insectile Aberration", p.text());
        assertTrue(ManualWire.command("m1", p.engineKind(), p.engineArgs()).contains(";back=true"));

        for (String bad : new String[]{
                move.formatted(plain), move.formatted(hidden), move.formatted(adventure),
                "{\"kind\":\"move\",\"object\":\"" + delver + "\",\"to\":\"graveyard\",\"back\":true}",
                "{\"kind\":\"move\",\"object\":\"" + delver + "\",\"to\":\"battlefield\",\"back\":true,\"faceDown\":true}"}) {
            assertThrows(Manual.Refusal.class, () -> Manual.plan(action(bad), s, "0", Manual.Level.RELAXED, IDS), bad);
        }
    }

    @Test
    void nothingDuringOpeningHands() {
        JsonObject s = state();
        s.addProperty("stage", "mulligan");
        Manual.annotate(s, "0", Manual.Level.FREE, Manual.Facts.NONE);
        assertEquals("free", s.getAsJsonObject("manual").get("level").getAsString());
        assertTrue(keys(s, HAND_0).isEmpty());
        assertThrows(Manual.Refusal.class, () -> Manual.plan(action("{\"kind\":\"draw\",\"count\":1}"), s, "0", Manual.Level.FREE, IDS));
    }

    @Test
    void hiddenInformationIsNeverReachable() {
        // A card in another player's hand or library is not in the viewer's state: its id is refused.
        assertThrows(Manual.Refusal.class, () -> plan(Manual.Level.FREE,
                "{\"kind\":\"move\",\"object\":\"00000000-0000-0000-0000-000000000999\",\"to\":\"battlefield\"}"));
        // Another player's face-down card: no move, no face up, no copy.
        for (String bad : new String[]{
                "{\"kind\":\"move\",\"object\":\"" + FACEDOWN_1 + "\",\"to\":\"hand\"}",
                "{\"kind\":\"face\",\"object\":\"" + FACEDOWN_1 + "\",\"down\":false}",
                "{\"kind\":\"token\",\"copyOf\":\"" + FACEDOWN_1 + "\"}"}) {
            assertThrows(Manual.Refusal.class, () -> plan(Manual.Level.FREE, bad), bad);
        }
        // Draw, mill, scry and shuffle are one's own.
        assertThrows(Manual.Refusal.class, () -> Manual.plan(action("{\"kind\":\"draw\",\"count\":1}"),
                annotated(Manual.Level.FREE), "1", Manual.Level.FREE, IDS));
    }

    @Test
    void relaxedAsksOwnerAndControllerAndTarget() throws Exception {
        Manual.Plan own = plan(Manual.Level.RELAXED, "{\"kind\":\"tap\",\"object\":\"" + FIELD_0 + "\",\"tapped\":true}");
        assertEquals(Set.of(), own.ask());
        Manual.Plan theirs = plan(Manual.Level.RELAXED, "{\"kind\":\"move\",\"object\":\"" + FIELD_1 + "\",\"to\":\"exile\"}");
        assertEquals(Set.of("1"), theirs.ask());
        assertEquals("move Grizzly Bears from the battlefield to exile", theirs.text());
        Manual.Plan give = plan(Manual.Level.RELAXED, "{\"kind\":\"control\",\"object\":\"" + FIELD_1 + "\",\"to\":\"2\"}");
        assertEquals(Set.of("1", "2"), give.ask(), "the controller and the receiver");
        Manual.Plan life = plan(Manual.Level.RELAXED, "{\"kind\":\"life\",\"seat\":\"2\",\"delta\":-3}");
        assertEquals(Set.of("2"), life.ask());
        assertEquals("take 3 from Bia's life", life.text());
        Manual.Plan free = plan(Manual.Level.FREE, "{\"kind\":\"life\",\"seat\":\"2\",\"delta\":-3}");
        assertEquals(Set.of(), free.ask(), "free asks nobody");
    }

    @Test
    void plansCarryEngineIds() throws Exception {
        Manual.Plan p = plan(Manual.Level.FREE, "{\"kind\":\"counters\",\"seat\":\"1\",\"counter\":\"poison\",\"delta\":2}");
        assertEquals("counters", p.engineKind());
        assertEquals("10000000-0000-0000-0000-000000000001", p.engineArgs().get("player"));
        Manual.Plan m = plan(Manual.Level.FREE, "{\"kind\":\"move\",\"object\":\"" + HAND_0 + "\",\"to\":\"battlefield\",\"tapped\":true}");
        assertEquals(Map.of("object", HAND_0, "to", "battlefield", "tapped", "true", "faceDown", "false"), m.engineArgs());
        Manual.Plan t = plan(Manual.Level.FREE, "{\"kind\":\"token\",\"name\":\"Spirit\",\"power\":1,\"toughness\":1,\"colors\":\"w\",\"types\":\"Creature - Spirit\",\"count\":2}");
        assertEquals("WSpirit", t.engineArgs().get("colors") + t.engineArgs().get("name"));
        assertEquals("create 2 Spirit tokens", t.text());
    }

    @Test
    void boundsAndNonsenseAreRefused() {
        for (String bad : new String[]{
                "{\"kind\":\"draw\",\"count\":500}",
                "{\"kind\":\"life\",\"seat\":\"1\",\"delta\":0}",
                "{\"kind\":\"counters\",\"object\":\"" + FIELD_0 + "\",\"counter\":\"<b>\",\"delta\":1}",
                "{\"kind\":\"counters\",\"object\":\"" + FIELD_0 + "\",\"counter\":\"charge\",\"delta\":1000}",
                "{\"kind\":\"pt\",\"object\":\"" + FIELD_0 + "\",\"mode\":\"set\",\"power\":-1,\"toughness\":2}",
                "{\"kind\":\"move\",\"object\":\"" + HAND_0 + "\",\"to\":\"stack\"}",
                "{\"kind\":\"tap\",\"object\":\"" + DFC_0 + "\",\"tapped\":true}",
                "{\"kind\":\"transform\",\"object\":\"" + FIELD_0 + "\"}",
                "{\"kind\":\"token\",\"name\":\"\"}",
                "{\"kind\":\"token\",\"name\":\"Golem\",\"power\":3}",
                "{\"kind\":\"control\",\"object\":\"" + FIELD_0 + "\",\"to\":\"0\"}",
                "{\"kind\":\"roll\",\"sides\":1}",
                "{\"kind\":\"teleport\"}"}) {
            assertThrows(Manual.Refusal.class, () -> plan(Manual.Level.FREE, bad), bad);
        }
    }

    @Test
    void wireRoundTrip() {
        String wire = ManualWire.command("m7", "move", Map.of("object", HAND_0, "to", "libraryTop"));
        assertTrue(wire.startsWith("eregion-manual:1;"));
        assertNull(ManualWire.reply("Rodrigo draws 2 cards (manual)"));
        ManualWire.Reply ok = ManualWire.reply("<font>eregion-manual-reply:1;id=m7;ok=true</font>");
        assertNotNull(ok);
        assertEquals("m7", ok.id());
        assertTrue(ok.ok());
        ManualWire.Reply no = ManualWire.reply("eregion-manual-reply:1;id=m8;ok=false;message=Not%20tapped.");
        assertFalse(no.ok());
        assertEquals("Not tapped.", no.message());
        assertEquals(new ManualWire.Mark("m9", true), ManualWire.mark("eregion-manual-log:1;begin=m9"));
        assertEquals(new ManualWire.Mark("m9", false), ManualWire.mark("<font>eregion-manual-log:1;end=m9</font>"));
        assertNull(ManualWire.mark("Ana loses 3 life"));
    }
}
