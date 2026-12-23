package io.eregion.play.bridge;

import mage.cards.decks.DeckCardInfo;
import mage.cards.decks.DeckCardLists;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class TypeRankingTest {

    @Test
    void theTypesMostOfTheDeckSharesComeFirst() {
        List<String> typeLines = List.of(
                "Legendary Creature — Human Cleric", "Creature — Angel", "Creature — Angel Warrior",
                "Creature — Demon", "Creature — Angel", "Artifact", "Legendary Creature — Time Lord Doctor");
        List<String> options = List.of("Advisor", "Angel", "Cleric", "Demon", "Human", "Time Lord", "Warrior", "Zombie");
        assertEquals(List.of("Angel", "Cleric", "Demon", "Human", "Time Lord", "Warrior"), TypeRanking.suggest(options, typeLines, 8));
    }

    @Test
    void engineMarksOnTheOptionAreIgnoredAndTheCountIsCapped() {
        List<String> typeLines = List.of("Creature — Cat", "Creature — Cat", "Creature — Dog");
        assertEquals(List.of("Cat (me)"), TypeRanking.suggest(List.of("Cat (me)", "Dog (opponent)"), typeLines, 1));
    }

    @Test
    void aChoiceThatIsNotAboutTypesGetsNothing() {
        assertEquals(List.of(), TypeRanking.suggest(List.of("Red", "Blue"), List.of("Creature — Angel"), 8));
    }

    @Test
    void aDeckGivesOneTypeLinePerCopyInTheDeckAndTheCommandZone() {
        DeckCardLists deck = new DeckCardLists();
        add(deck.getCards(), "Llanowar Elves", 2);
        add(deck.getCards(), "Forest", 1);
        add(deck.getSideboard(), "Serra Angel", 1);
        assertEquals(List.of("Creature — Elf Druid", "Creature — Elf Druid", "Land — Forest", "Creature — Angel"),
                TypeRanking.typeLines(deck));
    }

    @Test
    void anEntryTheEngineCannotBuildIsLeftOutAndAnUnknownDeckGivesNothing() {
        DeckCardLists deck = new DeckCardLists();
        deck.getCards().add(new DeckCardInfo("No Such Card", "1", "XXX", 1));
        add(deck.getCards(), "Serra Angel", 1);
        assertEquals(List.of("Creature — Angel"), TypeRanking.typeLines(deck));
        assertEquals(List.of(), TypeRanking.typeLines(null));
    }

    private static void add(List<DeckCardInfo> to, String name, int copies) {
        CardCatalog.Printing p = CardCatalog.byName(name);
        for (int i = 0; i < copies; i++) {
            to.add(new DeckCardInfo(p.name(), p.number(), p.setCode(), 1));
        }
    }
}
