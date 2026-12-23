package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import io.eregion.play.bridge.Prompts.EnginePrompt;
import mage.constants.PhaseStep;
import mage.interfaces.callback.ClientCallbackMethod;
import mage.players.net.SkipPrioritySteps;
import mage.players.net.UserSkipPrioritySteps;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Defects found in the real-engine playtest of 2026-12-15. */
class PlaytestFixTest {

    // ------------------------------------------------------------------ a card cast a second time

    /** One view of seat "0" (or "1"): the commander where it is, and whatever is on the stack. */
    private static void view(Knowledge k, String viewer, UUID commander, boolean commanderVisible, UUID spell) {
        k.beginView(viewer);
        if (commanderVisible) {
            k.card(commander, "Marwyn, the Nurturer", "0", null, true);
        }
        if (spell != null) {
            k.spell(spell, "Marwyn, the Nurturer", "0");
        }
        k.endView();
    }

    @Test
    void aCommanderCastASecondTimeIsMatchedToItsCardAgain() {
        Knowledge k = new Knowledge();
        UUID commander = UUID.randomUUID();
        UUID firstCast = UUID.randomUUID();
        UUID secondCast = UUID.randomUUID();

        view(k, "0", commander, true, null);                // in the command zone
        view(k, "1", commander, true, null);
        view(k, "0", commander, false, firstCast);          // cast: gone from the zone, a spell on the stack
        view(k, "1", commander, false, firstCast);
        assertEquals(commander, k.cardOfSpell(firstCast));

        view(k, "0", commander, true, null);                // resolved, died, moved back to the command zone
        view(k, "1", commander, true, null);
        view(k, "1", commander, false, secondCast);         // the other seat's view may come first
        view(k, "0", commander, false, secondCast);

        assertEquals(commander, k.cardOfSpell(secondCast), "the second cast is the same card");
        assertTrue(k.isCommander(k.cardOfSpell(secondCast)));
        assertEquals("0", k.ownerOf(k.cardOfSpell(secondCast)));
        assertEquals(commander, k.cardOfSpell(firstCast), "the first spell keeps its card for views still showing it");
    }

    @Test
    void aCopyOfASpellDoesNotTakeTheCardOfTheSpellStillOnTheStack() {
        Knowledge k = new Knowledge();
        UUID bolt = UUID.randomUUID();
        UUID spell = UUID.randomUUID();
        UUID copy = UUID.randomUUID();
        k.beginView("0");
        k.card(bolt, "Lightning Bolt", "0", null, false);
        k.endView();
        k.beginView("0");
        k.spell(spell, "Lightning Bolt", "0");
        k.endView();
        assertEquals(bolt, k.cardOfSpell(spell));
        k.beginView("0");
        k.spell(spell, "Lightning Bolt", "0");
        k.spell(copy, "Lightning Bolt", "0");
        k.endView();
        assertNull(k.cardOfSpell(copy));
        assertEquals("0", k.spellSeatHint(copy));
    }

    @Test
    void aCardBouncedAndCastAgainIsMatchedAgain() {
        Knowledge k = new Knowledge();
        UUID elves = UUID.randomUUID();
        UUID first = UUID.randomUUID();
        UUID second = UUID.randomUUID();
        k.beginView("0");
        k.card(elves, "Llanowar Elves", "0", null, false);          // in hand
        k.endView();
        k.beginView("0");
        k.spell(first, "Llanowar Elves", "0");
        k.endView();
        k.beginView("0");
        k.card(elves, "Llanowar Elves", "0", "0", false);           // on the battlefield, then back in hand
        k.endView();
        k.beginView("0");
        k.spell(second, "Llanowar Elves", "0");
        k.endView();
        assertEquals(elves, k.cardOfSpell(second));
    }

    @Test
    void theCommanderOfASeatIsFoundByName() {
        Knowledge k = new Knowledge();
        UUID mine = UUID.randomUUID();
        UUID theirs = UUID.randomUUID();
        k.beginView("0");
        k.card(mine, "Marwyn, the Nurturer", "0", null, true);
        k.card(theirs, "Marwyn, the Nurturer", "1", null, true);
        k.endView();
        assertEquals(mine, k.commanderNamed("0", "Marwyn, the Nurturer"));
        assertEquals(theirs, k.commanderNamed("1", "marwyn, the nurturer"));
        assertNull(k.commanderNamed("0", "Sol Ring"));
        assertNull(k.commanderNamed("2", "Marwyn, the Nurturer"));
    }

    // ------------------------------------------------------------------ priority in every step

    @Test
    void theEngineAsksInEveryStepThatHasPriorityOnEveryTurn() {
        UserSkipPrioritySteps stops = XmageSession.tableStops();
        for (SkipPrioritySteps turn : new SkipPrioritySteps[]{stops.getYourTurn(), stops.getOpponentTurn()}) {
            // XMage passes for the player, without asking, exactly when this is false and the stack is empty.
            for (PhaseStep step : PhaseStep.values()) {
                assertTrue(turn.isPhaseStepSet(step), "asks at " + step);
            }
        }
        assertTrue(stops.isStopOnDeclareAttackers());
        assertTrue(stops.isStopOnDeclareBlockersWithAnyPermanents());
        assertTrue(stops.isStopOnAllMainPhases());
        assertTrue(stops.isStopOnAllEndPhases());
        assertTrue(stops.isStopOnStackNewObjects());
        // Left off on purpose: it would end a long pass whenever the seat is attacked with nothing to block with.
        assertFalse(stops.isStopOnDeclareBlockersWithZeroPermanents());
    }

    // ------------------------------------------------------------------ paying from the pool

    private static JsonArray pool(String... letters) {
        JsonArray a = new JsonArray();
        for (String l : letters) {
            a.add(l);
        }
        return a;
    }

    @Test
    void payTheRestSpendsFloatingManaColourlessFirst() {
        assertEquals("C", Prompts.poolFirst(pool("C")));
        assertEquals("C", Prompts.poolFirst(pool("R", "G", "C")));
        assertEquals("R", Prompts.poolFirst(pool("R", "G")));
        assertNull(Prompts.poolFirst(pool()));
        assertNull(Prompts.poolFirst(null));
    }

    // ------------------------------------------------------------------ small things

    @Test
    void anAbilityOnTheStackIsNamedAfterItsSource() {
        assertEquals("Mishra's Factory ability", StateMapper.abilityName("Ability", "Mishra's Factory"));
        assertEquals("Mishra's Factory ability", StateMapper.abilityName("", "Mishra's Factory"));
        assertEquals("Mishra's Factory ability", StateMapper.abilityName(null, "Mishra's Factory"));
        assertEquals("Ability", StateMapper.abilityName("Ability", null));       // source hidden or unknown
        assertEquals("Ability", StateMapper.abilityName("Ability", " "));
        assertEquals("Cascade", StateMapper.abilityName("Cascade", "Bloodbraid Elf"));
    }

    private static EnginePrompt picker(ClientCallbackMethod method, String message, String... labels) {
        Map<UUID, String> abilities = new LinkedHashMap<>();
        for (String label : labels) {
            abilities.put(UUID.randomUUID(), label);
        }
        return new EnginePrompt(method, message, Map.of(), true, Set.of(), null, null, 0, 0, null, null, abilities, null);
    }

    @Test
    void onlyAOneEntryPlayPickerIsAnsweredByTheBridge() {
        EnginePrompt one = picker(ClientCallbackMethod.GAME_CHOOSE_ABILITY,
                "Choose spell or ability to play<br>Mishra's Factory [1a2]", "1. {1}: Becomes a 2/2 creature");
        assertEquals(one.abilities().keySet().iterator().next(), Prompts.onlyAbilityToPlay(one));
        // two entries: a real choice
        assertNull(Prompts.onlyAbilityToPlay(picker(ClientCallbackMethod.GAME_CHOOSE_ABILITY,
                "Choose spell or ability to play<br>Mishra's Factory [1a2]", "1. {T}: Add {C}.", "2. {1}: Becomes a 2/2 creature")));
        // another picker (a mode, a spell part to cast): never answered for the player
        assertNull(Prompts.onlyAbilityToPlay(picker(ClientCallbackMethod.GAME_CHOOSE_ABILITY, "Choose a mode", "1. Draw a card")));
        assertNull(Prompts.onlyAbilityToPlay(picker(ClientCallbackMethod.GAME_CHOOSE_ABILITY, "Choose ability to cast<br>Fire // Ice", "Cast Fire")));
        assertNull(Prompts.onlyAbilityToPlay(picker(ClientCallbackMethod.GAME_CHOOSE_ABILITY, "Choose spell or ability to play", "Cancel")));
    }
}
