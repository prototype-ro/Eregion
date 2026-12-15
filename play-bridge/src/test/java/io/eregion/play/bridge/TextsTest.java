package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TextsTest {

    @Test
    void manaCostIsCutFromThePayText() {
        assertEquals("{1}{G}", Texts.manaCost("Pay {1}{G}Elvish Mystic [abc]"));
        assertEquals("{G}", Texts.manaCost(Texts.plain("Pay <font color='x'>{G}</font>Llanowar Elves [9ad]")));
        assertEquals("{2}{W/U}{X}", Texts.manaCost("Pay {2}{W/U}{X}"));
    }

    @Test
    void selectedCounterIsRead() {
        assertArrayEquals(new int[]{1, 3, 2}, Texts.selectedOf("Select cards (selected 1 of 3, min 2)"));
        assertNull(Texts.selectedOf("Select a creature"));
    }

    @Test
    void commanderDamageLineIsRead() {
        Texts.CommanderHit hit = Texts.commanderDamage("<b>Commander</b> did 7 combat damage to player ana_1x2y.");
        assertNotNull(hit);
        assertEquals(7, hit.damage());
        assertEquals("ana_1x2y", hit.playerName());
        assertNull(Texts.commanderDamage("Flying"));
    }

    @Test
    void userNamesAreLegalAndDistinct() {
        Set<String> taken = new HashSet<>();
        String a = Texts.legalUserName("José da Silva!!", taken);
        String b = Texts.legalUserName("José da Silva!!", taken);
        String c = Texts.legalUserName("", taken);
        for (String n : new String[]{a, b, c}) {
            assertTrue(n.matches("[a-z0-9_]{3,14}"), n);
        }
        assertEquals(3, Set.of(a, b, c).size());
    }

    @Test
    void manaAbilitiesAreToldFromOtherAbilities() {
        assertTrue(Texts.isManaAbility("{T}: Add {G}."));
        assertTrue(Texts.isManaAbility("{T}: Add one mana of any color."));
        assertTrue(Texts.isManaAbility("{T}, Sacrifice this: Add {C}{C}."));
        assertFalse(Texts.isManaAbility("{1}{G}: This creature gets +1/+1 until end of turn."));
        assertFalse(Texts.isManaAbility("Play Forest"));
        assertFalse(Texts.isManaAbility("Cast Llanowar Elves"));
    }

    @Test
    void objectIdIsReadFromEngineMarkup() {
        UUID id = UUID.randomUUID();
        assertEquals(id, Texts.objectId("<font object_id='" + id + "'>Bear</font>"));
        assertNull(Texts.objectId("Bear"));
    }
}
