package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Pure logic added in the fix round after the first end-to-end runs. */
class FixRoundTest {

    @Test
    void playerFacingTextLosesObjectTagsAndStraySpaces() {
        assertEquals("Pay {1} Sol Ring", Texts.clean("Pay {1}Sol Ring [359]"));
        assertEquals("Pay {1}{G} Ursine Champion", Texts.clean("Pay {1}{G}Ursine Champion [adb]"));
        assertEquals("Elrond casts Sol Ring from hand", Texts.clean("Elrond  casts Sol Ring [359]  from hand "));
        assertEquals("Legendary Creature — Elf Druid", Texts.clean("Legendary Creature  — Elf Druid "));
        assertEquals("one\ntwo", Texts.clean("one  \n  two"));
        assertEquals("{T}: Add {G}.", Texts.clean("{T}: Add {G}."));
        assertEquals("", Texts.clean(null));
        // The cost is still read from the cleaned text.
        assertEquals("{1}", Texts.manaCost(Texts.clean("Pay {1}Sol Ring [359]")));
    }

    @Test
    void poolColoursAreOfferedOnlyWhenTheyCanPay() {
        assertFalse(Texts.poolCanPay("{B}{G}", "W"));
        assertTrue(Texts.poolCanPay("{B}{G}", "B"));
        assertTrue(Texts.poolCanPay("{B}{G}", "G"));
        assertTrue(Texts.poolCanPay("{1}{G}", "W"));         // generic takes any colour
        assertTrue(Texts.poolCanPay("{X}{R}", "C"));
        assertTrue(Texts.poolCanPay("{W/U}", "U"));
        assertFalse(Texts.poolCanPay("{W/U}", "B"));
        assertTrue(Texts.poolCanPay("{2/W}", "B"));
        assertTrue(Texts.poolCanPay("{G/P}", "G"));
        assertFalse(Texts.poolCanPay("{G/P}", "R"));
        assertFalse(Texts.poolCanPay("{C}", "G"));
        assertTrue(Texts.poolCanPay("{C}", "C"));
        assertTrue(Texts.poolCanPay("", "W"));               // cost not readable: hide nothing
        assertFalse(Texts.poolCanPay("{G}", "Z"));
    }

    @Test
    void aCounterWithoutLimitMeansAnyNumber() {
        assertArrayEquals(new int[]{0, -1, -1}, Texts.selectedOf("Select targets (selected 0)"));
        assertArrayEquals(new int[]{2, -1, 1}, Texts.selectedOf("Select targets (selected 2, min 1)"));
        assertArrayEquals(new int[]{1, 3, 2}, Texts.selectedOf("Select cards (selected 1 of 3, min 2)"));
        assertEquals("Select targets", Texts.withoutCounter("Select targets (selected 2)"));
    }

    @Test
    void pickLimitsComeFromTheCounter() {
        // Fireball, "any number of targets": the real maximum is everything on offer.
        assertArrayEquals(new int[]{0, 7}, Prompts.pickLimits(Texts.selectedOf("Select targets (selected 0)"), false, 7));
        // "up to three": three, less what is already chosen.
        assertArrayEquals(new int[]{0, 2}, Prompts.pickLimits(Texts.selectedOf("Select (selected 1 of 3)"), false, 9));
        // a minimum still to reach
        assertArrayEquals(new int[]{1, 2}, Prompts.pickLimits(Texts.selectedOf("Select (selected 1 of 3, min 2)"), true, 9));
        // never more than what is offered, never less than one
        assertArrayEquals(new int[]{1, 2}, Prompts.pickLimits(Texts.selectedOf("Select (selected 0 of 5)"), true, 2));
        assertArrayEquals(new int[]{0, 1}, Prompts.pickLimits(Texts.selectedOf("Select (selected 0)"), false, 0));
        // no counter: one at a time
        assertArrayEquals(new int[]{1, 1}, Prompts.pickLimits(null, true, 4));
        assertArrayEquals(new int[]{0, 1}, Prompts.pickLimits(null, false, 4));
    }

    @Test
    void anObjectIdThatIsNotAnIdIsSkipped() {
        UUID real = UUID.randomUUID();
        String notAnId = "zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz".replace('z', '-');      // 36 characters of the allowed set
        assertNull(Texts.objectId("<font object_id='" + notAnId + "'>x</font>"));
        assertEquals(real, Texts.objectId("<font object_id='" + notAnId + "'>x</font><font object_id='" + real + "'>y</font>"));
    }

    @Test
    void displayNamesAreSwappedInOnePass() {
        assertEquals("Bob and Carol", Texts.withDisplayNames("ana_1 and bob_2", Map.of("ana_1", "Bob", "bob_2", "Carol")));
        assertEquals("bob_2 says hi", Texts.withDisplayNames("ana_1 says hi", Map.of("ana_1", "bob_2", "bob_2", "Carol")));
    }

    @Test
    void commanderDamageNameStopsAtTheSentenceEnd() {
        assertEquals("ana_x1", Texts.commanderDamage("<b>Commander</b> did 7 combat damage to player ana_x1.").playerName());
        assertNull(Texts.commanderDamage("Commander did 7 combat damage to player ana_x1. Some extra."));
    }

    @Test
    void idsThatNameNothingInTheStateAreDropped() {
        com.google.gson.JsonObject state = com.google.gson.JsonParser.parseString("""
                {"seats":[{"id":"0","hand":null,"battlefield":[
                    {"id":"aura","attachedTo":"gone","targets":[]},
                    {"id":"sword","attachedTo":"bear","targets":[]},
                    {"id":"bear","attachedTo":null,"targets":[]}],
                  "graveyard":[],"exile":[],"command":[]}],
                 "stack":[{"id":"bolt","attachedTo":null,"targets":["0","bear","hidden"]}]}""").getAsJsonObject();
        StateMapper.withoutDanglingIds(state);
        var field = state.getAsJsonArray("seats").get(0).getAsJsonObject().getAsJsonArray("battlefield");
        assertTrue(field.get(0).getAsJsonObject().get("attachedTo").isJsonNull());
        assertEquals("bear", field.get(1).getAsJsonObject().get("attachedTo").getAsString());
        assertEquals("[\"0\",\"bear\"]", state.getAsJsonArray("stack").get(0).getAsJsonObject().get("targets").toString());
    }

    @Test
    void aSourceIsOfferedOnlyWhenItsManaCanPay() {
        assertFalse(Texts.manaAbilityCanPay("{T}: Add {R}.", "{B}"));
        assertTrue(Texts.manaAbilityCanPay("{T}: Add {R}.", "{1}{B}"));
        assertTrue(Texts.manaAbilityCanPay("{T}: Add {B} or {R}.", "{B}"));
        assertTrue(Texts.manaAbilityCanPay("{T}, Pay 1 life: Add one mana of any color.", "{B}"));
        assertFalse(Texts.manaAbilityCanPay("{T}: Add {C}{C}.", "{W}"));
        assertTrue(Texts.manaAbilityCanPay("{T}: Add {C}{C}.", "{2}{W}"));
        assertTrue(Texts.manaAbilityCanPay("{T}, Sacrifice a creature: Add {B}{B}.", "{B}"));
        assertFalse(Texts.manaAbilityCanPay("{1}, {T}: Add {R}{W}.", "{B}"));        // the {1} is a cost, not mana made
        assertTrue(Texts.manaAbilityCanPay("{T}: Add X mana in any combination of colors.", "{B}"));
        assertTrue(Texts.manaAbilityCanPay("Add mana", "{B}"));                    // unreadable: not hidden
    }

    @Test
    void aBlockTheEnginePutOnAnotherAttackerIsTakenBackAndRefused() {
        UUID blocker = UUID.randomUUID();
        UUID wantedAttacker = UUID.randomUUID();
        UUID otherAttacker = UUID.randomUUID();
        java.util.List<Object> sent = new java.util.ArrayList<>();
        Sequencers.Engine engine = new Sequencers.Engine() {
            @Override
            public void uuid(UUID id) {
                sent.add(id);
            }

            @Override
            public void bool(boolean value) {
                sent.add(value);
            }
        };
        Sequencers.Block seq = new Sequencers.Block(Map.of(blocker, wantedAttacker));
        Sequencers.Ask first = new Sequencers.Ask(Sequencers.Kind.BLOCKERS, "Select blockers", java.util.Set.of(blocker), false,
                Map.of(), Map.of(), 0);
        assertEquals(Sequencers.Outcome.WAIT, seq.start(first, engine).outcome());
        assertEquals(java.util.List.of(blocker), sent);
        // XMage did not ask for the attacker: it put the blocker on the only attacker it may block.
        Sequencers.Ask wrong = new Sequencers.Ask(Sequencers.Kind.BLOCKERS, "Select blockers", java.util.Set.of(), false,
                Map.of(), Map.of(blocker, java.util.Set.of(otherAttacker)), 0);
        assertEquals(Sequencers.Outcome.WAIT, seq.next(wrong, engine).outcome());
        assertEquals(java.util.List.of(blocker, blocker), sent);        // clicked again: the block is taken back
        Sequencers.Result r = seq.next(first, engine);
        assertEquals(Sequencers.Outcome.REFUSED, r.outcome());
        assertEquals("That creature cannot block that attacker.", r.error());
    }

    @Test
    void settingsHaveTheStatedDefaults() {
        Config real = Config.fromEnv(Map.of(), false);
        assertEquals("0.0.0.0", real.bindHost());
        assertFalse(real.loopbackOnly());
        assertEquals(30, real.absentPassSeconds());
        assertEquals(300, real.absentConcedeSeconds());
        assertEquals(10, real.resultRetryMinutes());
        Config dev = Config.fromEnv(Map.of(), true);
        assertEquals("127.0.0.1", dev.bindHost());
        assertTrue(dev.loopbackOnly());
        assertFalse(Config.fromEnv(Map.of("BRIDGE_BIND", "0.0.0.0"), true).loopbackOnly());
    }
}
