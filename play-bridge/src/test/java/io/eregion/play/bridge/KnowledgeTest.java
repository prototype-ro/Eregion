package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class KnowledgeTest {

    @Test
    void ownerControllerAndCommanderAreRemembered() {
        Knowledge k = new Knowledge();
        UUID card = UUID.randomUUID();
        k.beginView("0");
        k.card(card, "Marwyn, the Nurturer", "0", "1", true);
        k.endView();
        assertEquals("0", k.ownerOf(card));
        assertEquals("1", k.controllerOf(card));
        assertEquals("Marwyn, the Nurturer", k.nameOf(card));
        assertTrue(k.isCommander(card));
        assertTrue(k.commanderIds().contains(card));
    }

    @Test
    void aSpellIsMatchedToTheCardThatLeftItsOwnersView() {
        Knowledge k = new Knowledge();
        UUID elves = UUID.randomUUID();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();
        k.beginView("0");
        k.card(elves, "Llanowar Elves", "0", "0", false);
        k.card(forest, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.spell(spell, "Llanowar Elves");
        k.endView();

        assertEquals(elves, k.cardOfSpell(spell));
        assertEquals("0", k.ownerOf(k.cardOfSpell(spell)));
    }

    @Test
    void commanderDamageIsKeptPerDamagedSeat() {
        Knowledge k = new Knowledge();
        UUID commander = UUID.randomUUID();
        k.beginView("0");
        k.card(commander, "Marwyn, the Nurturer", "0", "0", true);
        k.commanderDamage(commander, "1", 3);
        k.commanderDamage(commander, "1", 5);
        k.endView();
        assertEquals(5, k.commanderDamageTo("1").get(commander));
        assertTrue(k.commanderDamageTo("2").isEmpty());
    }
}
