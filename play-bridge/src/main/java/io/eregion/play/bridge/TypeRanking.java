package io.eregion.play.bridge;

import mage.cards.Card;
import mage.cards.CardImpl;
import mage.cards.CardSetInfo;
import mage.cards.ExpansionSet;
import mage.cards.Sets;
import mage.cards.decks.DeckCardInfo;
import mage.cards.decks.DeckCardLists;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;

/** Which of a long choice's options the chooser's own deck carries as a subtype, the most common first. */
final class TypeRanking {

    private TypeRanking() {
    }

    /**
     * The type line of every card in a deck and its command zone, one per copy, built from XMage's card classes in this
     * process (no card database). A card that cannot be built here is left out; an unknown deck gives none.
     */
    static List<String> typeLines(DeckCardLists deck) {
        if (deck == null) {
            return List.of();
        }
        List<DeckCardInfo> entries = new ArrayList<>(deck.getCards());
        entries.addAll(deck.getSideboard());
        Map<String, String> known = new HashMap<>();
        List<String> lines = new ArrayList<>();
        for (DeckCardInfo entry : entries) {
            String line = known.computeIfAbsent(entry.getSetCode() + " " + entry.getCardNumber(), k -> typeLine(entry));
            for (int i = 0; !line.isEmpty() && i < Math.max(1, entry.getAmount()); i++) {
                lines.add(line);
            }
        }
        return lines;
    }

    /** "Creature — Elf Druid"; empty when the entry cannot be built. */
    private static String typeLine(DeckCardInfo entry) {
        try {
            ExpansionSet set = Sets.findSet(entry.getSetCode());
            if (set == null) {
                return "";
            }
            for (ExpansionSet.SetCardInfo info : set.getSetCardInfo()) {
                if (info.getCardNumber().equals(entry.getCardNumber()) && info.getName().equals(entry.getCardName())) {
                    Card card = CardImpl.createCard(info.getCardClass(),
                            new CardSetInfo(info.getName(), set.getCode(), info.getCardNumber(), info.getRarity()));
                    if (card == null) {
                        return "";
                    }
                    String types = card.getCardType().stream().map(Object::toString).collect(Collectors.joining(" "));
                    String subtypes = card.getSubtype().stream().map(Object::toString).collect(Collectors.joining(" "));
                    return subtypes.isEmpty() ? types : types + " — " + subtypes;
                }
            }
        } catch (Throwable t) {
            // a card class that does not load here: unknown
        }
        return "";
    }

    /**
     * @param options   the option labels, in the order offered (a label may end in XMage's "(me)" or "(opponent)")
     * @param typeLines the type line of every card in the chooser's deck, one per copy
     * @return at most {@code limit} labels; ties keep the offered order
     */
    static List<String> suggest(List<String> options, List<String> typeLines, int limit) {
        List<String> subtypes = new ArrayList<>();
        for (String line : typeLines) {
            int dash = line.indexOf('—');
            if (dash >= 0) {
                subtypes.add(" " + line.substring(dash + 1).trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ") + " ");
            }
        }
        record Counted(String label, int count, int at) {
        }
        List<Counted> counted = new ArrayList<>();
        for (int i = 0; i < options.size(); i++) {
            String word = " " + options.get(i).replaceAll("\\s*\\([^()]*\\)\\s*$", "").trim().toLowerCase(Locale.ROOT) + " ";
            int count = 0;
            for (String line : subtypes) {
                if (line.contains(word)) {
                    count++;
                }
            }
            if (count > 0) {
                counted.add(new Counted(options.get(i), count, i));
            }
        }
        counted.sort(Comparator.comparingInt((Counted c) -> -c.count()).thenComparingInt(Counted::at));
        return counted.stream().limit(limit).map(Counted::label).toList();
    }
}
