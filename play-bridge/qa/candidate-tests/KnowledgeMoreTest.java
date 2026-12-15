package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class KnowledgeMoreTest {

    @Test
    void unknownCardQueriesReturnNullFalseOrEmpty() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        assertNull(k.ownerOf(id));
        assertNull(k.controllerOf(id));
        assertNull(k.nameOf(id));
        assertFalse(k.isCommander(id));
        assertNull(k.cardOfSpell(id));
        assertTrue(k.commanderDamageTo("0").isEmpty());
        assertTrue(k.commanderIds().isEmpty());
    }

    @Test
    void endViewWithoutBeginViewReturnsFalse() {
        Knowledge k = new Knowledge();
        assertFalse(k.endView());
    }

    @Test
    void cardWithNullOwnerDoesNotMatchSpell() {
        Knowledge k = new Knowledge();
        UUID card = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(card, "Forest", null, null, false);
        k.spell(spell, "Forest");
        k.endView();

        assertNull(k.ownerOf(card));
        assertNull(k.controllerOf(card));
        assertEquals("Forest", k.nameOf(card));
        assertNull(k.cardOfSpell(spell));
    }

    @Test
    void visibleCardIsNotMatchedToSpell() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.spell(spell, "Forest");
        k.endView();

        assertEquals("0", k.ownerOf(forest));
        assertNull(k.cardOfSpell(spell));
    }

    @Test
    void wrongNameDoesNotMatch() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.spell(spell, "Mountain");
        k.endView();

        assertNull(k.cardOfSpell(spell));
    }

    @Test
    void spellMatchesMostRecentlySeenMissingCardWithSameName() {
        Knowledge k = new Knowledge();
        UUID forest1 = UUID.randomUUID();
        UUID forest2 = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(forest1, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.card(forest2, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.spell(spell, "Forest");
        boolean learned = k.endView();

        assertEquals(forest2, k.cardOfSpell(spell));
        assertTrue(learned);
    }

    @Test
    void onlyFirstUnmatchedSpellCanTakeACard() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.spell(first, "Forest");
        k.spell(second, "Forest");
        k.endView();

        assertEquals(forest, k.cardOfSpell(first));
        assertNull(k.cardOfSpell(second));
    }

    @Test
    void repeatedSpellCallBeforeMatchIsIdempotent() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.spell(spell, "Forest");
        k.spell(spell, "Forest");
        k.endView();

        assertEquals(forest, k.cardOfSpell(spell));
    }

    @Test
    void matchedSpellIsNotMatchedAgain() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("0");
        k.card(forest, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.spell(spell, "Forest");
        k.endView();

        assertEquals(forest, k.cardOfSpell(spell));

        k.beginView("0");
        k.spell(spell, "Forest");
        assertFalse(k.endView());
        assertEquals(forest, k.cardOfSpell(spell));
    }

    @Test
    void cardWithSameIdAsSpellIsNotMatched() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "0", false);
        k.spell(id, "Forest");
        k.endView();

        assertNull(k.cardOfSpell(id));
    }

    @Test
    void sameCardDataDoesNotTriggerChangedView() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "0", false);
        assertTrue(k.endView());
        assertFalse(k.isCommander(id));

        k.beginView("0");
        k.card(id, "Forest", "0", "0", false);
        assertFalse(k.endView());
    }

    @Test
    void controllerNullClearsControllerAndFallsBackToOwner() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "1", false);
        assertEquals("1", k.controllerOf(id));

        k.beginView("0");
        k.card(id, "Forest", "0", null, false);
        assertTrue(k.endView());
        assertEquals("0", k.ownerOf(id));
        assertEquals("0", k.controllerOf(id));
    }

    @Test
    void nullOwnerDoesNotClearExistingOwner() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "0", false);
        k.endView();

        k.beginView("0");
        k.card(id, "Forest", null, "0", false);
        assertFalse(k.endView());
        assertEquals("0", k.ownerOf(id));
        assertEquals("0", k.controllerOf(id));
    }

    @Test
    void nameCanBeUpdatedForExistingCard() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "0", false);
        assertEquals("Forest", k.nameOf(id));

        k.beginView("0");
        k.card(id, "Bayou", "0", "0", false);
        assertEquals("Bayou", k.nameOf(id));
    }

    @Test
    void commanderDamageZeroNegativeAndSameTotal() {
        Knowledge k = new Knowledge();
        UUID commander = UUID.randomUUID();
        UUID other = UUID.randomUUID();

        k.beginView("0");
        k.commanderDamage(commander, "1", 0);
        assertTrue(k.endView());
        assertTrue(k.commanderDamageTo("1").isEmpty());

        k.beginView("0");
        k.commanderDamage(commander, "1", 7);
        k.commanderDamage(other, "1", 2);
        assertTrue(k.endView());
        assertEquals(7, k.commanderDamageTo("1").get(commander));
        assertEquals(2, k.commanderDamageTo("1").get(other));

        k.beginView("0");
        k.commanderDamage(commander, "1", 7);
        assertFalse(k.endView());
        assertEquals(7, k.commanderDamageTo("1").get(commander));
        assertEquals(2, k.commanderDamageTo("1").get(other));

        k.beginView("0");
        k.commanderDamage(commander, "1", -1);
        assertTrue(k.endView());
        assertFalse(k.commanderDamageTo("1").containsKey(commander));
        assertEquals(2, k.commanderDamageTo("1").get(other));
    }

    @Test
    void commanderIdsReturnsCopy() {
        Knowledge k = new Knowledge();
        UUID id = UUID.randomUUID();

        k.beginView("0");
        k.card(id, "Forest", "0", "0", true);
        assertTrue(k.endView());

        k.beginView("0");
        k.card(id, "Forest", "0", "0", true);
        assertFalse(k.endView());

        List<UUID> ids = k.commanderIds();
        ids.clear();
        assertTrue(k.isCommander(id));
        assertEquals(1, k.commanderIds().size());
    }

    @Test
    void unmatchedSpellExactly400TicksOldStillMatches() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("x");
        k.card(forest, "Forest", "0", null, false);
        k.endView();

        k.beginView("x");
        k.spell(spell, "Forest");
        k.endView();

        for (int i = 0; i < 399; i++) {
            k.beginView("x");
            k.endView();
        }

        k.beginView("0");
        k.endView();

        assertEquals(forest, k.cardOfSpell(spell));
    }

    @Test
    void expiredUnmatchedSpellDoesNotMatchLater() {
        Knowledge k = new Knowledge();
        UUID forest = UUID.randomUUID();
        UUID spell = UUID.randomUUID();

        k.beginView("x");
        k.card(forest, "Forest", "0", null, false);
        k.endView();

        k.beginView("x");
        k.spell(spell, "Forest");
        k.endView();

        for (int i = 0; i < 401; i++) {
            k.beginView("x");
            k.endView();
        }

        k.beginView("0");
        k.endView();

        assertNull(k.cardOfSpell(spell));
    }
}
