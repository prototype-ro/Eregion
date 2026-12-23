package io.eregion.play.bridge;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Fixes from real-game QA: mana colour choices, opening-hand actions, rollback requests, games the engine ended unseen. */
class RealQaTest {

    @Test
    void manaColourChoicesAreRecognised() {
        assertTrue(Texts.isManaColorChoice("Pick a mana color"));
        assertTrue(Texts.isManaColorChoice("Select a color of mana to add 1 of it Treasure Token"));
        assertTrue(Texts.isManaColorChoice("Choose a mana colour"));
        assertFalse(Texts.isManaColorChoice("Choose a color"), "a colour named for a card's effect is not a mana choice");
        assertFalse(Texts.isManaColorChoice(null));
    }

    @Test
    void theOpeningHandPickIsRecognised() {
        assertTrue(Texts.isOpeningHandPick("Select a card for opening hand action"));
        assertFalse(Texts.isOpeningHandPick("Select a card to put on the bottom of your library"));
        assertFalse(Texts.isOpeningHandPick(null));
    }

    @Test
    void theRollbackRequestNamesThePlayerAsking() {
        assertEquals("Ana asks to roll back to the start of this turn. Allow?",
                Texts.rollbackRequest("Ana", "Allow rollback to the start of the current turn?"));
        assertEquals("Ana asks to roll back to the start of the previous turn. Allow?",
                Texts.rollbackRequest("Ana", "Allow rollback to the start of the previous turn?"));
        assertEquals("Ana asks to roll back 3 turns. Allow?", Texts.rollbackRequest("Ana", "Allow to rollback 3 turns?"));
        assertEquals("Another player asks to roll back to the start of this turn. Allow?",
                Texts.rollbackRequest(" ", "Allow rollback to the start of the current turn?"));
    }

    @Test
    void lostAndQuitLogLinesNameThePlayer() {
        assertEquals("raphael_side", Texts.outOfGame("raphael_side has lost the game"));
        assertEquals("raphael_side", Texts.outOfGame("raphael_side quits the match."));
        assertNull(Texts.outOfGame("raphael_side casts Lightning Bolt"));
        assertNull(Texts.outOfGame(null));
    }

    @Test
    void theFirstPriorityAfterTheSeatsOwnSpellLeftTheStackIsNotPassedForThem() {
        UUID spell = UUID.randomUUID();
        UUID trigger = UUID.randomUUID();
        Set<UUID> own = new HashSet<>(Set.of(spell));
        assertFalse(Room.leftStack(own, Set.of(trigger, spell), false), "still on the stack");
        assertTrue(Room.leftStack(own, Set.of(trigger), false), "resolved: the table gets this priority");
        assertFalse(Room.leftStack(own, Set.of(trigger), false), "only the first priority after it");
        Set<UUID> cancelled = new HashSet<>(Set.of(spell));
        assertFalse(Room.leftStack(cancelled, Set.of(), true), "backed out by the player: passing goes on as before");
        assertTrue(cancelled.isEmpty());
    }

    @Test
    void htmlEntitiesAreDecodedInEveryText() {
        assertEquals("Choose one \u2014\n\u2022 Draw a card.", Texts.plain("Choose one &mdash;<br>&bull; Draw a card."));
        assertEquals("Ana\u2019s \u2014 it's", Texts.plain("Ana&#8217;s &amp;mdash; it&#39;s"));
        assertEquals("&unknown; stays", Texts.plain("&unknown; stays"));
    }

    private static final Map<Character, Integer> EMPTY_POOL = Map.of();

    @Test
    void autoPayUsesOnlySourcesThatJustTap() {
        assertTrue(Prompts.isTapOnlyManaAbility("{T}: Add {R}."));
        assertTrue(Prompts.isTapOnlyManaAbility("{T}: Add {C}{C}."));
        assertFalse(Prompts.isTapOnlyManaAbility("{T}, Sacrifice this artifact: Add one mana of any color."), "Treasure");
        assertFalse(Prompts.isTapOnlyManaAbility("{1}, {T}: Add {B}{R}."), "Signet");
    }

    @Test
    void freeSourcesCoverFieryConfluenceWithoutTheTreasure() {
        Prompts.ManaUnit mountain = Prompts.made("{T}: Add {R}.");
        Prompts.ManaUnit solRing = Prompts.made("{T}: Add {C}{C}.");
        Prompts.ManaUnit tower = Prompts.made("{T}: Add one mana of any color in your commander's color identity.");
        assertEquals(2, solRing.amount());
        assertTrue(Prompts.freeSourcesCover("{2}{R}{R}", EMPTY_POOL, List.of(mountain, mountain, solRing)));
        assertTrue(Prompts.freeSourcesCover("{2}{R}{R}", EMPTY_POOL, List.of(mountain, tower, solRing)));
        assertFalse(Prompts.freeSourcesCover("{2}{R}{R}", EMPTY_POOL, List.of(mountain, solRing)), "one red short: the player is asked");
        assertTrue(Prompts.freeSourcesCover("{2}{R}{R}", Map.of('R', 1), List.of(mountain, solRing)), "the pool counts");
        assertFalse(Prompts.freeSourcesCover("{X}{R}", EMPTY_POOL, List.of(mountain, mountain)), "X is the player's");
    }

    @Test
    void theSingleOpeningHandQuestionNamesItsCard() {
        assertEquals("Leyline of Sanctity", Texts.openingHandCard("Put Leyline of Sanctity on the battlefield?"));
        assertNull(Texts.openingHandCard("Put a +1/+1 counter on it?"));
        assertNull(Texts.openingHandCard("Mulligan?"));
    }
}
