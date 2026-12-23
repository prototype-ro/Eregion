package io.eregion.play.bridge;

import com.google.gson.JsonObject;
import mage.abilities.Modes;
import mage.interfaces.callback.ClientCallbackMethod;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Stage 1: opening hands, game type, passing, modes, token art, day and night. */
class Stage1Test {

    // ------------------------------------------------------------------ opening hands

    private static final Set<String> SEVEN = Set.of("a", "b", "c", "d", "e", "f", "g");
    private static final Set<String> SEVEN_NEW = Set.of("h", "i", "j", "k", "l", "m", "n");

    @Test
    void everySeatIsAskedAsSoonAsItSeesItsHandAndTheAnswerWaitsForTheEngine() {
        Mulligans m = new Mulligans(0);
        Mulligans.Seat s = new Mulligans.Seat();
        assertFalse(m.shouldOffer(s, Set.of()), "no hand yet");
        assertTrue(m.shouldOffer(s, SEVEN));
        assertEquals("s1-m1", m.offer(s, "s1"));
        assertFalse(m.shouldOffer(s, SEVEN), "asked once");
        // The engine asks before the player answered: held.
        assertEquals(Mulligans.Do.HOLD, m.onAsk(s, SEVEN).what());
        assertFalse(m.answer(s, true), "a first keep puts nothing on the bottom");
        assertEquals(Mulligans.Do.ANSWER_KEEP, m.onAsk(s, SEVEN).what());
        assertEquals(Mulligans.Phase.DONE, s.phase);
    }

    @Test
    void anAnswerGivenBeforeTheEngineAsksIsUsedAtOnce() {
        Mulligans m = new Mulligans(0);
        Mulligans.Seat s = new Mulligans.Seat();
        m.offer(s, "s2");
        m.answer(s, false);
        assertEquals(Mulligans.Do.ANSWER_MULLIGAN, m.onAsk(s, SEVEN).what());
        assertEquals(1, s.taken);
        assertEquals(Mulligans.Phase.WAIT_HAND, s.phase);
    }

    /** CR 103.5: the bottom cards are chosen once, after keeping, from the full seven. */
    @Test
    void londonBottomComesAfterTheKeepNotAfterEachMulligan() {
        Mulligans m = new Mulligans(0);
        Mulligans.Seat s = new Mulligans.Seat();
        m.offer(s, "s1");
        m.answer(s, false);
        m.onAsk(s, SEVEN);                                   // first mulligan taken
        // XMage deals seven and asks for a bottom card at once: held, and the player decides on the new seven.
        assertEquals(Mulligans.Do.OFFER_AND_HOLD, m.onBottom(s, List.copyOf(SEVEN_NEW)).what());
        m.offer(s, "s1");
        assertEquals(1, m.bottomCount(s));
        assertEquals(Mulligans.Do.HOLD, m.onBottom(s, List.copyOf(SEVEN_NEW)).what());
        // Mulligan again: the engine's bottom question for the hand being shuffled away is answered with any card.
        m.answer(s, false);
        Mulligans.Step any = m.onBottom(s, List.of("h", "i"));
        assertEquals(Mulligans.Do.FEED, any.what());
        assertEquals("h", any.card());
        assertEquals(Mulligans.Do.ANSWER_MULLIGAN, m.onAsk(s, SEVEN_NEW).what());
        assertEquals(2, s.taken);
        // The third seven: keep, two cards to the bottom, chosen from the seven.
        assertTrue(m.shouldOffer(s, Set.of("o", "p", "q", "r", "s", "t", "u")));
        m.offer(s, "s1");
        assertTrue(m.answer(s, true), "a keep after two mulligans asks for two cards");
        assertEquals(2, m.bottomCount(s));
        m.bottoms(s, List.of("q", "t"));
        assertEquals(new Mulligans.Step(Mulligans.Do.FEED, "q"), m.onBottom(s, List.of("o", "p", "q", "r", "s", "t", "u")));
        assertEquals(new Mulligans.Step(Mulligans.Do.FEED, "t"), m.onBottom(s, List.of("o", "p", "r", "s", "t", "u")));
        assertEquals(Mulligans.Do.ANSWER_KEEP, m.onAsk(s, Set.of("o", "p", "r", "s", "u")).what());
    }

    /** CR 103.5c: with three or more players the first mulligan is free. */
    @Test
    void theFirstMulliganIsFreeInMultiplayer() {
        Mulligans m = new Mulligans(Room.freeMulligans(4));
        assertEquals(1, m.free());
        assertEquals(0, Room.freeMulligans(2));
        Mulligans.Seat s = new Mulligans.Seat();
        m.offer(s, "s3");
        m.answer(s, false);
        m.onAsk(s, SEVEN);
        assertEquals(0, m.bottomCount(s));
        assertTrue(m.shouldOffer(s, SEVEN_NEW));
        m.offer(s, "s3");
        assertFalse(m.answer(s, true), "keep after the free mulligan: no bottom");
        // The same seven again (a free mulligan deals no new hand when the engine keeps the hand size): no new offer.
        Mulligans.Seat t = new Mulligans.Seat();
        t.phase = Mulligans.Phase.WAIT_HAND;
        t.handAtMulligan = SEVEN;
        assertFalse(m.shouldOffer(t, SEVEN));
    }

    @Test
    void twoPlayersPlayTheDuelSoTheStarterSkipsTheFirstDraw() {
        assertEquals("Commander Two Player Duel", Room.gameType(false, 2));
        assertEquals("Commander Free For All", Room.gameType(false, 3));
        assertEquals("Commander Free For All", Room.gameType(false, 4));
        assertEquals("Freeform Unlimited Commander", Room.gameType(true, 2));
    }

    // ------------------------------------------------------------------ passing and modes

    @Test
    void manaAbilitiesAreNoResponse() {
        assertTrue(Prompts.isManaAbility("{T}: Add {G}."));
        assertTrue(Prompts.isManaAbility("{1}, {T}: Add {U}{B}."), "a Signet: mana and tapping only");
        assertTrue(Prompts.isManaAbility("{Q}: Add {C}."));
        assertTrue(Prompts.isManaAbility("{T}: Add {R}. Shivan Reef deals 1 damage to you."), "the damage is the effect, not a cost");
        assertFalse(Prompts.isManaAbility("Cast Lightning Bolt"));
        assertFalse(Prompts.isManaAbility("{1}{G}: Regenerate Wall."));
        assertFalse(Prompts.isManaAbility("{T}: Draw a card. Add nothing."));
        assertEquals(List.of("nextStep", "stackEmpty", "endOfTurn", "myTurn", "endStep", "nextMain", "endStepBeforeMyTurn"),
                Prompts.PASS_UNTIL);
    }

    /** CR 605.3a: a mana ability with a real cost is a play in response (death triggers, saving a creature from exile). */
    @Test
    void manaAbilitiesWithARealCostAreAResponse() {
        assertFalse(Prompts.isManaAbility("Sacrifice a creature: Add {C}{C}."), "Ashnod's Altar");
        assertFalse(Prompts.isManaAbility("Sacrifice a creature: Add one mana of any color."), "Phyrexian Altar");
        assertFalse(Prompts.isManaAbility("{T}, Sacrifice this artifact: Add one mana of any color."), "Treasure");
        assertFalse(Prompts.isManaAbility("{T}, Sacrifice Lotus Petal: Add one mana of any color."));
        assertFalse(Prompts.isManaAbility("{T}, Exile a creature you control: Add X mana in any combination of colors..."), "Food Chain, cut by XMage");
        assertFalse(Prompts.isManaAbility("Sacrifice an artifact: Add {U}."), "KCI");
        assertFalse(Prompts.isManaAbility("{T}, Pay 1 life: Add {B}."));
        assertFalse(Prompts.isManaAbility("{T}, Remove a charge counter from this artifact: Add one mana of any color."));
        assertFalse(Prompts.isManaAbility("Discard a card: Add {R}."));
        // XMage cuts the names it lists at 50 characters; cut before the colon, the player is asked.
        assertFalse(Prompts.isManaAbility("{T}, Remove a charge counter from Coalition Relic..."));
    }

    private static Prompts.EnginePrompt picker(String text, Map<UUID, String> choices) {
        return new Prompts.EnginePrompt(ClientCallbackMethod.GAME_CHOOSE_ABILITY, text, Map.of(), true, Set.of(), null, null,
                0, 0, null, null, choices, null);
    }

    @Test
    void chooseOneOrMoreIsOneQuestionAndChooseOneStaysAsItWas() {
        Map<UUID, String> modes = new LinkedHashMap<>();
        modes.put(UUID.randomUUID(), "Create a Treasure token.");
        modes.put(UUID.randomUUID(), "Create a 2/2 Shapeshifter.");
        modes.put(UUID.randomUUID(), "Draw a card.");
        modes.put(Modes.CHOOSE_OPTION_CANCEL_ID, "Cancel");
        Prompts.EnginePrompt many = picker("Choose mode (selected 0 of 3, min 1)<br>Black Market Connections", modes);
        assertArrayEquals(new int[]{0, 3, 1}, Prompts.modeCounter(many));
        assertFalse(Prompts.isModeFollowUp(many));
        Prompts.EnginePrompt next = picker("Choose mode (selected 1 of 3, min 1)<br>Black Market Connections", modes);
        assertNull(Prompts.modeCounter(next));
        assertTrue(Prompts.isModeFollowUp(next));
        Prompts.EnginePrompt one = picker("Choose mode (selected 0 of 1, min 1)<br>Fire // Ice Charm", modes);
        assertNull(Prompts.modeCounter(one), "choose one keeps the single choice");
        assertNull(Prompts.modeCounter(picker("Choose mode (selected 0 of 5 {P})", modes)), "paws stay one at a time");
        assertTrue(Prompts.isModeControl(Modes.CHOOSE_OPTION_DONE_ID));
        assertTrue(Prompts.isModeControl(Modes.CHOOSE_OPTION_CANCEL_ID));
        assertFalse(Prompts.isModeControl(UUID.randomUUID()));
    }

    @Test
    void confluencesSayTheSameModeMayBeChosenAgain() {
        assertTrue(Prompts.repeatRule("Choose three. You may choose the same mode more than once."));
        assertTrue(Prompts.repeatRule("Choose three. You may choose the same mode <i>more than once</i>."));
        assertFalse(Prompts.repeatRule("Choose one or more —"));
        assertFalse(Prompts.repeatRule(null));
        assertFalse(Prompts.modesRepeat(picker("Choose mode (selected 0 of 3, min 3)<br>Fiery Confluence", Map.of())),
                "nothing on the stack to read: no repeats");
    }

    /** A cast is followed by the top of the stack: its own spell first, then anything else above it ends it. */
    @Test
    void aTriggerAboveTheCastEndsTheCast() {
        UUID old = UUID.randomUUID();
        UUID spell = UUID.randomUUID();
        UUID trigger = UUID.randomUUID();
        Set<UUID> before = Set.of(old);
        assertEquals(Room.CastProgress.SAME, Room.castProgress(before, null, old, false), "nothing new yet");
        assertEquals(Room.CastProgress.CAST_SEEN, Room.castProgress(before, null, spell, false));
        assertEquals(Room.CastProgress.SAME, Room.castProgress(before, spell, spell, false), "still casting it");
        assertEquals(Room.CastProgress.CAST_OVER, Room.castProgress(before, spell, trigger, true), "a cast trigger is not the cast");
        assertEquals(Room.CastProgress.CAST_OVER, Room.castProgress(before, null, trigger, true), "a land's landfall trigger");
    }

    /** CR 103.5: the others see a decision only once the engine, going round in turn order, has asked for it. */
    @Test
    void aDecisionMadeAheadStaysHiddenUntilTheEngineAsks() {
        Mulligans m = new Mulligans(0);
        Mulligans.Seat late = new Mulligans.Seat();
        m.offer(late, "s2");
        m.answer(late, false);                       // decided before the engine reached this seat
        assertEquals("deciding", m.shownState(late));
        assertEquals(0, late.shownTaken);
        m.onAsk(late, SEVEN);                        // the engine asks: answered at once, now public
        assertEquals(1, late.shownTaken);
        assertEquals("deciding", m.shownState(late));
        m.offer(late, "s2");
        assertTrue(m.answer(late, true));            // keeps, one card to the bottom, engine not there yet
        assertEquals("deciding", m.shownState(late));
        assertEquals(Mulligans.Do.HOLD, m.onAsk(late, SEVEN_NEW).what());
        assertEquals("bottom", m.shownState(late), "its turn: choosing the bottom card is seen");
        m.bottoms(late, List.of("h"));
        assertEquals("deciding", m.shownState(late));
        assertEquals(Mulligans.Do.ANSWER_KEEP, m.onAsk(late, SEVEN_NEW).what());
        assertEquals("kept", m.shownState(late));
        Mulligans.Seat other = new Mulligans.Seat();
        m.offer(other, "s3");
        m.answer(other, true);
        m.finish(other);
        assertEquals("kept", m.shownState(other), "the game began: everything is public");
    }

    private static Prompts.EnginePrompt target(Map<String, java.io.Serializable> options) {
        return new Prompts.EnginePrompt(ClientCallbackMethod.GAME_TARGET, "Select any target", options, false, Set.of(UUID.randomUUID()),
                null, null, 0, 0, null, null, null, null);
    }

    /** XMage says with its "Done" button whether no further pick is allowed; a cast target is never "required" for a human. */
    @Test
    void anEmptyPickIsOnlyOfferedWhenXmageWouldTakeIt() {
        Prompts.EnginePrompt bolt = target(Map.of("targetZone", "ALL"));
        assertEquals(Boolean.FALSE, Prompts.emptyOk(bolt));
        assertArrayEquals(new int[]{1, 1}, Prompts.pickLimits(null, false, 3, Prompts.emptyOk(bolt)), "Bolt's target is not optional");
        Prompts.EnginePrompt any = target(Map.of("targetZone", "BATTLEFIELD", "UI.right.btn.text", "Done"));
        assertEquals(Boolean.TRUE, Prompts.emptyOk(any));
        assertArrayEquals(new int[]{0, 3}, Prompts.pickLimits(new int[]{0, -1, -1}, false, 3, Prompts.emptyOk(any)));
        assertNull(Prompts.emptyOk(target(Map.of())), "no word from XMage: the old reading stays");
        assertArrayEquals(new int[]{0, 1}, Prompts.pickLimits(null, false, 3));
    }

    // ------------------------------------------------------------------ markers and token art

    @Test
    void dayAndNightAreReadFromTheLog() {
        assertEquals("night", Texts.dayNight("It has become night"));
        assertEquals("day", Texts.dayNight("It has become day."));
        assertNull(Texts.dayNight("Ana casts Brutal Cathar"));
        assertArrayEquals(new String[]{"Ana", "they"}, Texts.firstTurn("Ana chooses that they take the first turn"));
        assertArrayEquals(new String[]{"P0", "P1"}, Texts.firstTurn("P0 chooses that P1 take the first turn"));
        assertNull(Texts.firstTurn("P0 keeps hand"));
    }

    @Test
    void tokenSearchesGoFromTheSetToTheNameAnywhere() {
        TokenArt.Want soldier = new TokenArt.Want("token", "Soldier Token", "C21", "1", "1", "W");
        assertEquals(List.of("!\"Soldier\" type:token set:tc21", "!\"Soldier\" type:token", "!\"Soldier Token\" type:token"),
                TokenArt.queries(soldier));
        assertEquals("tc21", TokenArt.tokenSet("C21"));
        assertEquals("tmh2", TokenArt.tokenSet("tmh2"));
        assertNull(TokenArt.tokenSet(""));
        TokenArt.Want emblem = new TokenArt.Want("emblem", "Emblem Chandra", "KLD", null, null, null);
        assertEquals(List.of("type:emblem type:\"Chandra\" set:tkld", "type:emblem type:\"Chandra\""), TokenArt.queries(emblem));
    }

    @Test
    void theBestPrintingMatchesPowerToughnessAndColour() {
        String body = """
                {"data":[
                 {"name":"Soldier","set":"tmsh","collector_number":"3","power":"1","toughness":"1","colors":["R"],
                  "image_uris":{"normal":"https://cards.scryfall.io/normal/front/r.jpg","art_crop":"https://cards.scryfall.io/art_crop/front/r.jpg"}},
                 {"name":"Soldier","set":"tc21","collector_number":"2","power":"1","toughness":"1","colors":["W"],
                  "image_uris":{"normal":"https://cards.scryfall.io/normal/front/w.jpg","art_crop":"https://cards.scryfall.io/art_crop/front/w.jpg"}},
                 {"name":"Soldier","set":"ttle","collector_number":"2","power":"2","toughness":"2","colors":["W"],
                  "image_uris":{"normal":"https://cards.scryfall.io/normal/front/x.jpg"}}
                ]}""";
        JsonObject best = TokenArt.best(body, new TokenArt.Want("token", "Soldier Token", "C21", "1", "1", "W"));
        assertNotNull(best);
        assertEquals("tc21", best.get("setCode").getAsString());
        assertEquals("https://cards.scryfall.io/normal/front/w.jpg", best.get("normal").getAsString());
        assertTrue(best.get("back").isJsonNull());
        assertNull(TokenArt.best("{\"object\":\"error\"}", new TokenArt.Want("token", "X", null, null, null, null)));
    }

    @Test
    void aLookUpRunsOnceAndTellsTheRoomsWhenItArrives() throws Exception {
        List<String> asked = new ArrayList<>();
        TokenArt art = new TokenArt(url -> {
            synchronized (asked) {
                asked.add(url);
            }
            return url.contains("set%3Atc21") ? """
                    {"data":[{"name":"Soldier","set":"tc21","collector_number":"2","power":"1","toughness":"1","colors":["W"],
                     "image_uris":{"normal":"https://cards.scryfall.io/normal/front/w.jpg"}}]}""" : null;
        }, true);
        java.util.concurrent.CountDownLatch told = new java.util.concurrent.CountDownLatch(1);
        art.listen(told::countDown);
        TokenArt.Want soldier = new TokenArt.Want("token", "Soldier Token", "C21", "1", "1", "W");
        assertNull(art.image(TokenArt.Style.OFFICIAL, soldier), "nothing while it is looked up");
        assertNull(art.image(TokenArt.Style.OFFICIAL, soldier));
        assertTrue(told.await(5, java.util.concurrent.TimeUnit.SECONDS));
        JsonObject image = art.image(TokenArt.Style.OFFICIAL, soldier);
        assertNotNull(image);
        assertEquals("tc21", image.get("setCode").getAsString());
        assertEquals(1, asked.size(), "one search, found in the set");
    }
}
