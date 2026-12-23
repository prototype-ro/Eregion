package io.eregion.play.bridge;

import mage.MageInt;
import mage.cards.Card;
import mage.cards.CardImpl;
import mage.cards.CardSetInfo;
import mage.cards.ExpansionSet;
import mage.cards.Sets;
import mage.view.CardView;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** basePower and baseToughness of a GameObject: where they come from and when they are null. */
class BasePTTest {

    /** A MageInt as the engine leaves it: printed base, base after copy and setting effects, value shown. */
    private static MageInt mageInt(int printed, int base, int shown) {
        return new MageInt(printed, base, shown, Integer.toString(base));
    }

    @Test
    void plainCreatureHasBaseEqualToWhatIsShown() {
        assertEquals("2", StateMapper.basePT("2", mageInt(2, 2, 2), false));
    }

    @Test
    void pumpedAndShrunkCreaturesKeepTheirBase() {
        assertEquals("2", StateMapper.basePT("5", mageInt(2, 2, 5), false));      // +3/+3, counters or an Equipment
        assertEquals("2", StateMapper.basePT("1", mageInt(2, 2, 1), false));      // -1/-1
        assertEquals("2", StateMapper.basePT("-1", mageInt(2, 2, -1), false));    // below zero is still a number
    }

    @Test
    void copyAndTransformedCardUseTheBaseOfWhatTheyAreNow() {
        // A Clone (printed 0/0) that is a copy of a 4/4: XMage moves the modified base to 4.
        assertEquals("4", StateMapper.basePT("4", mageInt(0, 4, 4), false));
        // The back face of a double-faced card and a token: no card of that name, the view's base is used.
        assertEquals("3", StateMapper.basePT("4", mageInt(1, 3, 4), false));
    }

    @Test
    void starValuesHaveNoBase() {
        // On the battlefield the engine shows a number and keeps the computed value as the base:
        // only the printed card says it is a "*".
        assertNull(StateMapper.basePT("4", mageInt(0, 4, 4), true));
        assertNull(StateMapper.basePT("5", mageInt(1, 5, 5), true));
        // A view that shows no number has no base either.
        assertNull(StateMapper.basePT("*", new MageInt(0, "*"), false));
    }

    @Test
    void nothingToTellFromIsNull() {
        assertNull(StateMapper.basePT("2", null, false));                 // a view without original values
        assertNull(StateMapper.basePT(null, mageInt(2, 2, 2), false));
        assertNull(StateMapper.basePT("", MageInt.EmptyMageInt, false));
        assertNull(StateMapper.basePT("0", MageInt.EmptyMageInt, false)); // not a creature card
    }

    @Test
    void starCardsAreKnownByTheirDefiningAbility() {
        assertFalse(CardCatalog.hasStarPT("Grizzly Bears"));
        assertTrue(CardCatalog.hasStarPT("Tarmogoyf"));                 // "*" / "1+*"
        assertFalse(CardCatalog.hasStarPT("Glorious Anthem"));          // a continuous effect, not a defining one
        assertFalse(CardCatalog.hasStarPT("Mishra's Factory"));
        assertFalse(CardCatalog.hasStarPT("Soldier Token That Is No Card"));
        assertFalse(CardCatalog.hasStarPT("Morph: Gathan Raiders"));
        assertFalse(CardCatalog.hasStarPT(""));
        assertFalse(CardCatalog.hasStarPT(null));
    }

    /** The view XMage builds for a real card carries the MageInt the mapping reads. */
    @Test
    void cardViewCarriesOriginalValues() {
        CardView bears = new CardView(card("Grizzly Bears"));
        assertNotNull(bears.getOriginalPower());
        boolean star = CardCatalog.hasStarPT(bears.getName());
        assertEquals("2", StateMapper.basePT(bears.getPower(), bears.getOriginalPower(), star));
        assertEquals("2", StateMapper.basePT(bears.getToughness(), bears.getOriginalToughness(), star));

        CardView goyf = new CardView(card("Tarmogoyf"));
        assertNotNull(goyf.getOriginalPower());
        star = CardCatalog.hasStarPT(goyf.getName());
        assertNull(StateMapper.basePT(goyf.getPower(), goyf.getOriginalPower(), star));
        assertNull(StateMapper.basePT(goyf.getToughness(), goyf.getOriginalToughness(), star));
    }

    /** Rules text names the object itself where XMage writes "{this}" (Shock, not "{this} deals 2 damage"). */
    @Test
    void rulesTextNamesTheObjectItself() {
        CardView shock = new CardView(card("Shock"));
        String raw = String.join("\n", shock.getRules());
        assertTrue(raw.contains("{this}"), raw);
        String text = Texts.withThis(raw, StateMapper.thisName(shock));
        assertTrue(text.startsWith("Shock deals 2 damage to any target"), text);
        assertFalse(text.contains("{this}"));
        assertEquals("this card deals 2 damage", Texts.withThis("{this} deals 2 damage", null));
        assertEquals("Draw a card.", Texts.withThis("Draw a card.", "Opt"));
    }

    private static Card card(String name) {
        CardCatalog.Printing p = CardCatalog.byName(name);
        ExpansionSet set = Sets.findSet(p.setCode());
        for (ExpansionSet.SetCardInfo info : set.getSetCardInfo()) {
            if (info.getName().equals(p.name()) && info.getCardNumber().equals(p.number())) {
                return CardImpl.createCard(info.getCardClass(),
                        new CardSetInfo(info.getName(), set.getCode(), info.getCardNumber(), info.getRarity()));
            }
        }
        throw new IllegalStateException(name);
    }
}
