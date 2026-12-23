package io.eregion.play.bridge;

import mage.cards.Card;
import mage.cards.CardImpl;
import mage.cards.CardSetInfo;
import mage.cards.ExpansionSet;
import mage.cards.Sets;
import mage.cards.decks.DeckCardInfo;
import mage.cards.decks.DeckCardLists;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Card look-ups from the XMage set classes in mage-sets.jar, in this process and
 * without the server's card database. The server resolves a deck entry by set
 * code and collector number, so every entry sent must exist in XMage's sets.
 */
public final class CardCatalog {

    private CardCatalog() {
    }

    public record Printing(String name, String setCode, String number) {
    }

    /** Exact printing if XMage has it, otherwise any printing with that name in that set, otherwise null. */
    public static Printing find(String name, String setCode, String number) {
        ExpansionSet set = setCode == null ? null : Sets.findSet(setCode.toUpperCase());
        if (set == null) {
            return null;
        }
        Printing byName = null;
        for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
            if (c.getName().equalsIgnoreCase(name)) {
                if (number == null || c.getCardNumber().equalsIgnoreCase(number)) {
                    return new Printing(c.getName(), set.getCode(), c.getCardNumber());
                }
                if (byName == null) {
                    byName = new Printing(c.getName(), set.getCode(), c.getCardNumber());
                }
            }
        }
        return byName;
    }

    /** Any printing of the name in any set XMage knows; slow (walks every set), cache the result. */
    public static Printing findAnywhere(String name) {
        for (ExpansionSet set : Sets.getInstance().values()) {
            for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
                if (c.getName().equalsIgnoreCase(name)) {
                    return new Printing(c.getName(), set.getCode(), c.getCardNumber());
                }
            }
        }
        return null;
    }

    private static volatile java.util.Map<String, Printing> byName;

    static String key(String name) {
        String s = java.text.Normalizer.normalize(name, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return s.toLowerCase(java.util.Locale.ROOT).replace('\u2019', '\'').trim();
    }

    /** Name to one printing, over every set; built once (about a second). Accepts Scryfall's "Front // Back". */
    public static Printing byName(String name) {
        java.util.Map<String, Printing> index = byName;
        if (index == null) {
            index = new java.util.HashMap<>();
            for (ExpansionSet set : Sets.getInstance().values()) {
                for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
                    index.putIfAbsent(key(c.getName()), new Printing(c.getName(), set.getCode(), c.getCardNumber()));
                }
            }
            byName = index;
        }
        Printing p = index.get(key(name));
        if (p == null && name.contains(" // ")) {
            p = index.get(key(name.substring(0, name.indexOf(" // "))));
        }
        return p;
    }

    private static final java.util.Map<String, Boolean> starPT = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Whether the card of that name has a printed power or toughness that is not a number
     * ("*", "1+*"). XMage's card classes do not keep the "*": such a card is written as 0 with
     * an ability that defines the value (a continuous effect in sublayer 7a, the
     * characteristic-defining one), so that ability is what is looked for. False when XMage
     * has no card of the name (a token, the back face of a double-faced card, "Morph: ...") or
     * the card cannot be built here. Each name is worked out once.
     */
    public static boolean hasStarPT(String name) {
        if (name == null || name.isEmpty()) {
            return false;
        }
        return starPT.computeIfAbsent(key(name), k -> {
            try {
                Printing p = byName(name);
                ExpansionSet set = p == null ? null : Sets.findSet(p.setCode());
                if (set == null) {
                    return false;
                }
                for (ExpansionSet.SetCardInfo info : set.getSetCardInfo()) {
                    if (info.getName().equals(p.name()) && info.getCardNumber().equals(p.number())) {
                        Card card = CardImpl.createCard(info.getCardClass(),
                                new CardSetInfo(info.getName(), set.getCode(), info.getCardNumber(), info.getRarity()));
                        if (card == null || !key(card.getName()).equals(k)) {
                            return false;                           // "Front // Back" matched by its front only
                        }
                        for (mage.abilities.Ability ability : card.getAbilities()) {
                            for (mage.abilities.effects.Effect effect : ability.getEffects()) {
                                if (effect instanceof mage.abilities.effects.ContinuousEffect ce
                                        && ce.getSublayer() == mage.constants.SubLayer.CharacteristicDefining_7a) {
                                    return true;
                                }
                            }
                        }
                        return false;
                    }
                }
            } catch (Throwable t) {
                // a card class that does not load here: unknown
            }
            return false;
        });
    }

    /**
     * Deck from the TSV that eregion_deck.sh prints (board, qty, name, ...): the commander board
     * goes to XMage's sideboard, main to the deck; other boards are ignored. Unknown names are
     * returned in {@code missing} and left out.
     */
    public static DeckCardLists fromEregionTsv(java.nio.file.Path tsv, String deckName, List<String> missing)
            throws java.io.IOException {
        DeckCardLists deck = new DeckCardLists();
        deck.setName(deckName);
        deck.setAuthor("Eregion Play");
        for (String line : java.nio.file.Files.readAllLines(tsv)) {
            String[] f = line.split("\t", -1);
            if (f.length < 3 || !(f[0].equals("main") || f[0].equals("commander"))) {
                continue;
            }
            Printing p = byName(f[2].trim());
            if (p == null) {
                missing.add(f[2].trim());
                continue;
            }
            int qty = Integer.parseInt(f[1].trim());
            List<DeckCardInfo> target = f[0].equals("commander") ? deck.getSideboard() : deck.getCards();
            for (int i = 0; i < qty; i++) {
                target.add(new DeckCardInfo(p.name(), p.number(), p.setCode(), 1));
            }
        }
        return deck;
    }

    /**
     * A legal 100-card mono-green Commander deck built from a few core sets:
     * one legendary creature as commander (XMage keeps it in the sideboard),
     * up to 36 cheap green spells (singleton) and Forests for the rest.
     */
    public static DeckCardLists sampleMonoGreenCommander(String deckName) {
        String[] setCodes = {"DOM", "M19", "M20", "M21"};
        Printing commander = null;
        List<Printing> spells = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        Printing forest = null;

        for (String code : setCodes) {
            ExpansionSet set = Sets.findSet(code);
            if (set == null) {
                continue;
            }
            for (ExpansionSet.SetCardInfo info : set.getSetCardInfo()) {
                if (info.getName().equals("Forest")) {
                    if (forest == null) {
                        forest = new Printing("Forest", code, info.getCardNumber());
                    }
                    continue;
                }
                if (seen.contains(info.getName())) {
                    continue;
                }
                Card card;
                try {
                    card = CardImpl.createCard(info.getCardClass(),
                            new CardSetInfo(info.getName(), code, info.getCardNumber(), info.getRarity()));
                } catch (Throwable t) {
                    continue;
                }
                if (card == null || card.isLand()) {
                    continue;
                }
                var identity = card.getColorIdentity();
                if (!(identity.isGreen() && identity.getColorCount() == 1)) {
                    continue;
                }
                Printing p = new Printing(info.getName(), code, info.getCardNumber());
                if (commander == null && card.isLegendary() && card.isCreature() && card.getManaValue() <= 4) {
                    commander = p;
                    seen.add(info.getName());
                } else if (card.isCreature() && card.getManaValue() <= 4 && spells.size() < 36) {
                    spells.add(p);
                    seen.add(info.getName());
                }
            }
        }
        if (commander == null || forest == null) {
            throw new IllegalStateException("Could not build the sample deck from " + String.join(",", setCodes));
        }

        DeckCardLists deck = new DeckCardLists();
        deck.setName(deckName);
        deck.setAuthor("Eregion Play");
        for (Printing p : spells) {
            deck.getCards().add(new DeckCardInfo(p.name(), p.number(), p.setCode(), 1));
        }
        int lands = 99 - spells.size();
        // DeckCardInfo caps the amount per entry, so add Forests one by one.
        for (int i = 0; i < lands; i++) {
            deck.getCards().add(new DeckCardInfo(forest.name(), forest.number(), forest.setCode(), 1));
        }
        deck.getSideboard().add(new DeckCardInfo(commander.name(), commander.number(), commander.setCode(), 1));
        return deck;
    }
}
