package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * A spell cast face down belongs to the seat that held priority when it first showed. Seen live (2026-12-23): no
 * hint was kept for a face-down spell, so it was sent as the spell of whoever held priority at the moment, and
 * changed sides (and lost its controller's picture) when the other player got priority.
 */
class FaceDownSpellSeatTest {

    @Test
    void theCasterOfAFaceDownSpellIsTheSeatWithPriorityWhenItFirstShowed() {
        Knowledge k = new Knowledge();
        UUID spell = UUID.randomUUID();
        k.beginView("0");
        k.faceDownSpell(spell, "0");            // seat 0 cast it and still holds priority
        k.endView();
        k.beginView("1");
        k.faceDownSpell(spell, "0");
        k.endView();
        assertEquals("0", k.spellSeatHint(spell));

        k.beginView("0");
        k.faceDownSpell(spell, "1");            // priority has gone to seat 1
        k.endView();
        k.beginView("1");
        k.faceDownSpell(spell, "1");
        k.endView();
        assertEquals("0", k.spellSeatHint(spell), "the first sighting stays");
    }

    @Test
    void aFaceDownSpellIsNeverMatchedToACardByName() {
        Knowledge k = new Knowledge();
        UUID hidden = UUID.randomUUID();
        UUID spell = UUID.randomUUID();
        k.beginView("1");
        k.card(hidden, "", "1", null, false);   // a card of seat 1 with no name known
        k.endView();
        k.beginView("1");                       // it has left seat 1's view, and a face-down spell shows
        k.faceDownSpell(spell, "0");
        k.endView();
        assertNull(k.cardOfSpell(spell));
        assertNull(k.ownerOf(spell));
        assertEquals("0", k.spellSeatHint(spell));
    }

    @Test
    void noHintIsNoHint() {
        Knowledge k = new Knowledge();
        UUID spell = UUID.randomUUID();
        k.beginView("0");
        k.faceDownSpell(spell, null);
        k.endView();
        assertNull(k.spellSeatHint(spell));
        k.beginView("0");
        k.faceDownSpell(spell, "1");
        k.endView();
        assertEquals("1", k.spellSeatHint(spell));
    }
}
