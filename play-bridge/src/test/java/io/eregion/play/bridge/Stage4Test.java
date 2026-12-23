package io.eregion.play.bridge;

import mage.players.PlayableObjectStats;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Stage-4 rules QA fixes. */
class Stage4Test {

    // ------------------------------------------------------------------ F1: an action's key and label from one record

    @SuppressWarnings("unchecked")
    private static void addRecord(PlayableObjectStats stats, String group, UUID id, String text) throws Exception {
        Class<?> record = Class.forName("mage.players.PlayableObjectRecord");
        Constructor<?> c = record.getConstructor(UUID.class, String.class);
        c.setAccessible(true);
        Field f = PlayableObjectStats.class.getDeclaredField(group);
        f.setAccessible(true);
        ((List<Object>) f.get(stats)).add(c.newInstance(id, text));
    }

    @Test
    void eachActionKeepsItsOwnText() throws Exception {
        // Hanweir Battlements: XMage keeps the ids in their order but sorts the texts, so zipping them swaps the two.
        UUID haste = UUID.randomUUID();
        UUID meld = UUID.randomUUID();
        UUID mana = UUID.randomUUID();
        PlayableObjectStats stats = new PlayableObjectStats();
        addRecord(stats, "basicManaAbilities", mana, "{T}: Add {C}.");
        addRecord(stats, "other", haste, "{R}, {T}: Target creature gains haste until end of turn.");
        addRecord(stats, "other", meld, "{3}{R}{R}, {T}: If you both own and control {this} and a creature named Hanweir Garrison...");
        List<UUID> ids = stats.getPlayableAbilityIds();
        List<String> names = stats.getPlayableAbilityNames();
        assertNotEquals(names.indexOf("{R}, {T}: Target creature gains haste until end of turn."), ids.indexOf(haste),
                "XMage's own lists do not line up (the bug)");

        List<Map.Entry<UUID, String>> pairs = StateMapper.playableAbilities(stats);
        assertEquals(3, pairs.size());
        assertEquals(mana, pairs.get(0).getKey(), "mana abilities first, as XMage groups them");
        for (Map.Entry<UUID, String> p : pairs) {
            if (p.getKey().equals(haste)) {
                assertTrue(p.getValue().contains("haste"));
            }
            if (p.getKey().equals(meld)) {
                assertTrue(p.getValue().contains("Hanweir Garrison"));
            }
        }
        assertEquals(names, pairs.stream().map(Map.Entry::getValue).toList(), "shown in XMage's order");
    }

    // ------------------------------------------------------------------ F9: labels

    @Test
    void anActionLabelNamesTheCardAndIsWholeWhereTheRulesHaveIt() {
        String rules = "{T}: Add {C}.\n{3}{R}{R}, {T}: If you both own and control Hanweir Battlements and a creature named Hanweir Garrison, exile them, then meld them into Hanweir, the Writhing Township.";
        assertEquals("{3}{R}{R}, {T}: If you both own and control Hanweir Battlements and a creature named Hanweir Garrison, exile them, then meld them into Hanweir, the Writhing Township.",
                StateMapper.actionLabel("{3}{R}{R}, {T}: If you both own and control {this}...", "Hanweir Battlements", rules));
        assertEquals("Sacrifice Treasure: Add one mana of any color.",
                StateMapper.actionLabel("Sacrifice {this}: Add one mana of any color.", "Treasure", ""));
        // As seen live: XMage cut inside "{this}", and the battlefield's rules text kept "{this}" too.
        assertEquals("{3}{R}{R}, {T}: If you both own and control Hanweir Battlements and a creature named Hanweir Garrison, exile them.",
                StateMapper.actionLabel("{3}{R}{R}, {T}: If you both own and control {this...", "Hanweir Battlements",
                        "{T}: Add {C}.\n{3}{R}{R}, {T}: If you both own and control {this} and a creature named Hanweir Garrison, exile them."));
        assertEquals("Something cut...", StateMapper.actionLabel("Something cut...", "X", "Other line"), "kept when no rules line matches");
    }

    // ------------------------------------------------------------------ F4: an away seat's "none" answers

    private static com.google.gson.JsonObject prompt(String json) {
        return com.google.gson.JsonParser.parseString(json).getAsJsonObject();
    }

    @Test
    void anAwaySeatDeclinesWhatHasANoneAndWaitsOnRequiredChoices() {
        assertEquals("{\"kind\":\"attackers\",\"attacks\":[]}", Room.absentAnswer("attackers", prompt("{}")).toString());
        assertEquals("{\"kind\":\"blockers\",\"blocks\":[]}", Room.absentAnswer("blockers", prompt("{}")).toString());
        assertEquals("{\"kind\":\"yesNo\",\"value\":false}", Room.absentAnswer("yesNo", prompt("{}")).toString());
        assertNull(Room.absentAnswer("yesNo", prompt("{\"purpose\":\"manualApproval\"}")));
        assertEquals("{\"kind\":\"pick\",\"ids\":[]}", Room.absentAnswer("pick", prompt("{\"min\":0}")).toString());
        assertNull(Room.absentAnswer("pick", prompt("{\"min\":1}")), "a required target waits");
        assertNull(Room.absentAnswer("choice", prompt("{\"min\":1}")));
        assertNull(Room.absentAnswer("mana", prompt("{}")));
        assertNull(Room.absentAnswer("distribute", prompt("{}")));
    }
}
