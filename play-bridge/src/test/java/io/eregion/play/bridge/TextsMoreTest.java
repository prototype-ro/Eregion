package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class TextsMoreTest {

    @Test
    void plainNullIsEmpty() {
        assertEquals("", Texts.plain(null));
    }

    @Test
    void plainKeepsLineBreaksFromBrAndRemovesTagsAndTrims() {
        assertEquals("a\nb", Texts.plain("a<br>b"));
        assertEquals("a\nb", Texts.plain("a<br/>b"));
        assertEquals("a\nb", Texts.plain("a<BR />b"));
        assertEquals("Hello", Texts.plain("  <b>Hello</b>  "));
    }

    @Test
    void plainDecodesEntities() {
        assertEquals("<>\"'&", Texts.plain("&lt;&gt;&quot;&#39;&amp;"));
        assertEquals("a b", Texts.plain("a&nbsp;b"));
    }

    @Test
    void objectIdReturnsNullForNullAndWrongQuoteStyle() {
        assertNull(Texts.objectId(null));
        assertNull(Texts.objectId("<font object_id=\"00000000-0000-0000-0000-000000000000\">Bear</font>"));
    }

    @Test
    void objectIdReadsFirstEmbeddedId() {
        UUID first = UUID.fromString("00000000-0000-0000-0000-000000000000");
        UUID second = UUID.fromString("11111111-1111-1111-1111-111111111111");
        assertEquals(first, Texts.objectId("<font object_id='" + first + "'>Bear</font><font object_id='" + second + "'>Wolf</font>"));
    }

    @Test
    void objectIdReturnsNullForMalformedThirtySixCharacterValue() {
        String malformed = "-".repeat(36);
        assertNull(Texts.objectId("<font object_id='" + malformed + "'>Bear</font>"));
    }

    @Test
    void manaCostNeedsPayAtStartAndIsCaseSensitive() {
        assertEquals("", Texts.manaCost("pay {G}"));
        assertEquals("{1}{G}", Texts.manaCost("  Pay {1}{G}"));
        assertEquals("", Texts.manaCost(null));
    }

    @Test
    void selectedCounterAbsentMinIsMinusOne() {
        assertArrayEquals(new int[]{1, 3, -1}, Texts.selectedOf("Choose (selected 1 of 3)"));
    }

    @Test
    void selectedCounterEdges() {
        assertNull(Texts.selectedOf(null));
        assertNull(Texts.selectedOf(""));
        assertNull(Texts.selectedOf("selected 1 of 3, min 2"));
        assertArrayEquals(new int[]{0, 0, -1}, Texts.selectedOf("(selected 0 of 0)"));
    }

    @Test
    void withoutCounterRemovesAllCountersAndTrims() {
        assertEquals("Choose cards", Texts.withoutCounter("  Choose cards (selected 1 of 3, min 2)  "));
        assertEquals("", Texts.withoutCounter("(selected 1 of 3)"));
        assertEquals("", Texts.withoutCounter(null));
        assertEquals("A  B", Texts.withoutCounter("A (selected 1 of 2) B"));
    }

    @Test
    void manaAbilityEdges() {
        assertFalse(Texts.isManaAbility(null));
        assertFalse(Texts.isManaAbility(""));
        assertFalse(Texts.isManaAbility(": Add a card."));
        assertTrue(Texts.isManaAbility("{T}: ADD {G}."));
        assertTrue(Texts.isManaAbility("{T}: Add <b>{G}</b>."));
    }

    @Test
    void commanderDamageHandlesNullAndNoPeriodAndZeroDamage() {
        assertNull(Texts.commanderDamage(null));
        Texts.CommanderHit noPeriod = Texts.commanderDamage("Commander did 0 combat damage to player ana");
        assertNotNull(noPeriod);
        assertEquals(0, noPeriod.damage());
        assertEquals("ana", noPeriod.playerName());
    }

    @Test
    void commanderDamageKeepsPlayerNameWithSpaces() {
        Texts.CommanderHit hit = Texts.commanderDamage("Commander did 5 combat damage to player ana x");
        assertNotNull(hit);
        assertEquals("ana x", hit.playerName());
    }

    @Test
    void commanderDamageIgnoresTrailingTextAfterPlayerSentence() {
        assertNull(Texts.commanderDamage("Commander did 7 combat damage to player ana_x1. Some extra."));
    }

    @Test
    void legalUserNameTruncatesBaseToEightAndRegistersNameInTaken() {
        Set<String> taken = new HashSet<>();
        String name = Texts.legalUserName("abcdefghijklmnop", taken);
        assertTrue(name.startsWith("abcdefgh_"), name);
        assertEquals(13, name.length());
        assertTrue(taken.contains(name));
    }

    @Test
    void legalUserNameFallsBackForNoAsciiLettersOrDigits() {
        Set<String> taken = new HashSet<>();
        String name = Texts.legalUserName("日本語!", taken);
        assertTrue(name.startsWith("p_"), name);
        assertTrue(name.matches("[a-z0-9_]{3,14}"), name);
    }

    @Test
    void withDisplayNamesNullIsEmptyAndEmptyMapLeavesTextAlone() {
        assertEquals("", Texts.withDisplayNames(null, Map.of()));
        assertEquals("ana", Texts.withDisplayNames("ana", Map.of()));
    }

    @Test
    void withDisplayNamesReplacesEveryOccurrence() {
        assertEquals("Anna plays with Anna and Bob", Texts.withDisplayNames("ana plays with ana and bob", Map.of("ana", "Anna", "bob", "Bob")));
    }

    @Test
    void withDisplayNamesDoesNotCascadeReplacements() {
        Map<String, String> names = new LinkedHashMap<>();
        names.put("a", "b");
        names.put("b", "c");
        assertEquals("b", Texts.withDisplayNames("a", names));
    }
}
