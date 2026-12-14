package io.eregion.play.bridge;

import io.eregion.play.bridge.LobbyData.CardEntry;
import io.eregion.play.bridge.LobbyData.DeckExport;
import mage.cards.ExpansionSet;
import mage.cards.MeldCard;
import mage.cards.Sets;
import mage.cards.decks.DeckCardInfo;
import mage.cards.decks.DeckCardLists;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Turns a deck export into what XMage takes: every card resolved to a printing XMage has
 * (the exported set code and collector number when XMage has that printing, otherwise any
 * printing with that name), meld results dropped, unknown names reported.
 */
public final class DeckResolver {

    private DeckResolver() {
    }

    private record Known(String name, String set, String number, Class<?> cardClass, mage.constants.Rarity rarity) {
    }

    public record Resolved(DeckCardLists deck, List<ImageRegistry.Entry> entries, List<String> unknown, List<String> dropped,
                           int mainCount, int commanderCount) {
    }

    private static volatile Map<String, List<Known>> index;

    private static Map<String, List<Known>> index() {
        Map<String, List<Known>> idx = index;
        if (idx == null) {
            synchronized (DeckResolver.class) {
                idx = index;
                if (idx == null) {
                    idx = new HashMap<>();
                    for (ExpansionSet set : Sets.getInstance().values()) {
                        for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
                            idx.computeIfAbsent(Texts.nameKey(c.getName()), k -> new ArrayList<>())
                                    .add(new Known(c.getName(), set.getCode(), c.getCardNumber(), c.getCardClass(), c.getRarity()));
                        }
                    }
                    index = idx;
                }
            }
        }
        return idx;
    }

    /** Loads the name index now instead of at the first game (about a second). */
    public static int warmUp() {
        return index().size();
    }

    private static Known find(String name, String set, String number) {
        List<Known> all = index().get(Texts.nameKey(name));
        if (all == null && name.contains(" // ")) {
            // Scryfall writes two-faced cards as "Front // Back"; XMage lists all but split cards under the front face.
            all = index().get(Texts.nameKey(name.substring(0, name.indexOf(" // "))));
        }
        if (all == null || all.isEmpty()) {
            return null;
        }
        for (Known k : all) {
            if (k.set().equalsIgnoreCase(set) && k.number().equalsIgnoreCase(number)) {
                return k;
            }
        }
        for (Known k : all) {
            if (k.set().equalsIgnoreCase(set)) {
                return k;
            }
        }
        return all.get(0);
    }

    /** Brisela and the like: the melded side is a card class in XMage's sets but not a deck card. */
    private static boolean isMeldResult(Known k) {
        return MeldCard.class.isAssignableFrom(k.cardClass());
    }

    public static Resolved resolve(DeckExport export) {
        DeckCardLists deck = new DeckCardLists();
        deck.setName(export.deckName() == null ? "Deck" : export.deckName());
        deck.setAuthor("Eregion");
        List<ImageRegistry.Entry> entries = new ArrayList<>();
        List<String> unknown = new ArrayList<>();
        List<String> dropped = new ArrayList<>();
        Map<String, Integer> copies = new HashMap<>();
        int main = 0;
        int commanders = 0;
        for (CardEntry c : export.cards()) {
            Known k = find(c.name(), c.setCode(), c.collectorNumber());
            if (k == null) {
                unknown.add(c.name());
                continue;
            }
            if (isMeldResult(k)) {
                dropped.add(c.name());
                continue;
            }
            boolean commander = "commander".equals(c.board());
            List<DeckCardInfo> target = commander ? deck.getSideboard() : deck.getCards();
            for (int i = 0; i < Math.max(1, c.quantity()); i++) {
                target.add(new DeckCardInfo(k.name(), k.number(), k.set(), 1));
                int copy = copies.merge(Texts.nameKey(c.name()), 1, Integer::sum) - 1;
                entries.add(new ImageRegistry.Entry(c.name(), k.set(), k.number(), c.setCode(), c.collectorNumber(),
                        c.imageNormal(), c.imageArtCrop(), c.imageBack(), c.custom(), copy));
                if (commander) {
                    commanders++;
                } else {
                    main++;
                }
            }
        }
        return new Resolved(deck, entries, unknown, dropped, main, commanders);
    }
}
