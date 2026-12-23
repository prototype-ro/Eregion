package io.eregion.play.bridge;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * What the room has learned about game objects from all seats' views together, for the facts
 * XMage's views do not state per object: who owns a card, who controls a permanent, which
 * cards are commanders, which card a spell on the stack is, and commander damage.
 *
 * A card keeps its XMage id in every zone except the stack, where the spell has an id of its
 * own, a new one each time the card is cast. A new spell is matched to the card with the same
 * name that has just vanished from its owner's view and is not behind another spell on the
 * stack now; until the owner's view arrives the spell is unmatched.
 *
 * Not thread safe; the room's single thread owns it.
 */
public final class Knowledge {

    private static final class CardInfo {
        String nameKey;
        String name;
        String owner;
        String controller;
        long lastSeen;
    }

    private record Pending(String nameKey, long since) {
    }

    private final Map<UUID, CardInfo> cards = new HashMap<>();
    private final Set<UUID> commanders = new HashSet<>();
    private final Map<UUID, UUID> spellToCard = new HashMap<>();
    private final Map<UUID, Pending> unmatched = new LinkedHashMap<>();
    private final Map<UUID, String> spellHints = new HashMap<>();
    private final Map<String, Long> viewTick = new HashMap<>();
    /** commander id -> damaged seat -> combat damage dealt. */
    private final Map<UUID, Map<String, Integer>> commanderDamage = new HashMap<>();

    private long tick;
    private boolean changed;
    private final Set<UUID> stackNow = new HashSet<>();

    /** Start of one seat's view. */
    public void beginView(String viewerSeat) {
        tick++;
        changed = false;
        stackNow.clear();
        viewTick.put(viewerSeat, tick);
    }

    /** A card or permanent seen in a zone other than the stack. Controller may be null (not a permanent). */
    public void card(UUID id, String name, String ownerSeat, String controllerSeat, boolean commander) {
        CardInfo info = cards.get(id);
        if (info == null) {
            info = new CardInfo();
            cards.put(id, info);
            changed = true;
        }
        if (info.nameKey == null || (name != null && !name.isEmpty())) {
            info.nameKey = Texts.nameKey(name);
            info.name = name;
        }
        if (ownerSeat != null && !ownerSeat.equals(info.owner)) {
            info.owner = ownerSeat;
            changed = true;
        }
        if (controllerSeat == null ? info.controller != null : !controllerSeat.equals(info.controller)) {
            info.controller = controllerSeat;
            changed = true;
        }
        info.lastSeen = tick;
        if (commander && commanders.add(id)) {
            changed = true;
        }
    }

    /** A spell seen on the stack, with no idea who cast it. */
    public void spell(UUID spellId, String name) {
        spell(spellId, name, null);
    }

    /**
     * A spell seen on the stack. {@code seatHint} is the seat that most likely cast it (the one
     * holding priority when the spell first shows); it is kept from the first sighting and used
     * only while the spell is matched to no card.
     */
    public void spell(UUID spellId, String name, String seatHint) {
        stackNow.add(spellId);
        if (seatHint != null) {
            spellHints.putIfAbsent(spellId, seatHint);
        }
        if (!spellToCard.containsKey(spellId) && !unmatched.containsKey(spellId) && !cards.containsKey(spellId)) {
            unmatched.put(spellId, new Pending(Texts.nameKey(name), tick));
        }
    }

    /**
     * A spell cast face down, seen on the stack. Only who most likely cast it is kept (the seat holding priority at
     * the first sighting): what card it is stays unknown here, so it is never matched to a card by name.
     */
    public void faceDownSpell(UUID spellId, String seatHint) {
        if (seatHint != null) {
            spellHints.putIfAbsent(spellId, seatHint);
        }
    }

    /** Commander damage as XMage states it on the commander ("did N combat damage to player X"). */
    public void commanderDamage(UUID commanderId, String damagedSeat, int total) {
        Integer old = commanderDamage.computeIfAbsent(commanderId, k -> new HashMap<>()).put(damagedSeat, total);
        if (old == null || old != total) {
            changed = true;
        }
    }

    /**
     * End of the view: tries to match unmatched spells. Returns true when something was learned
     * that can change what other seats were told (they should get a fresh state).
     */
    public boolean endView() {
        // A card is spoken for only while its spell is on the stack. A card can be cast again
        // later (a commander from the command zone, a card returned to hand, flashback), and the
        // new spell has a new id; the old spell keeps its entry for views that still show it.
        Set<UUID> taken = new HashSet<>();
        for (UUID spellId : stackNow) {
            UUID card = spellToCard.get(spellId);
            if (card != null) {
                taken.add(card);
            }
        }
        for (Iterator<Map.Entry<UUID, Pending>> it = unmatched.entrySet().iterator(); it.hasNext(); ) {
            Map.Entry<UUID, Pending> e = it.next();
            UUID best = null;
            long bestSeen = -1;
            for (Map.Entry<UUID, CardInfo> c : cards.entrySet()) {
                CardInfo info = c.getValue();
                if (info.owner == null || !info.nameKey.equals(e.getValue().nameKey()) || taken.contains(c.getKey())) {
                    continue;
                }
                Long ownerView = viewTick.get(info.owner);
                boolean missing = ownerView != null && info.lastSeen < ownerView;
                if (missing && info.lastSeen > bestSeen) {
                    best = c.getKey();
                    bestSeen = info.lastSeen;
                }
            }
            if (best != null) {
                spellToCard.put(e.getKey(), best);
                taken.add(best);
                it.remove();
                changed = true;
            } else if (tick - e.getValue().since() > 400) {
                it.remove();   // a copy of a spell, or a card nobody ever saw: stays unmatched
            }
        }
        return changed;
    }

    public String ownerOf(UUID cardId) {
        CardInfo info = cards.get(cardId);
        return info == null ? null : info.owner;
    }

    public String controllerOf(UUID cardId) {
        CardInfo info = cards.get(cardId);
        return info == null ? null : (info.controller != null ? info.controller : info.owner);
    }

    /** The card's printed name as last seen face up, or null. */
    public String nameOf(UUID cardId) {
        CardInfo info = cards.get(cardId);
        return info == null ? null : info.name;
    }

    public boolean isCommander(UUID cardId) {
        return commanders.contains(cardId);
    }

    /** The card behind a spell on the stack, or null while unmatched. */
    public UUID cardOfSpell(UUID spellId) {
        return spellToCard.get(spellId);
    }

    /** The seat that held priority when an unmatched spell first showed, or null. */
    public String spellSeatHint(UUID spellId) {
        return spellHints.get(spellId);
    }

    /** The commander card of a seat with this name, or null. */
    public UUID commanderNamed(String seat, String name) {
        String key = Texts.nameKey(name);
        for (UUID id : commanders) {
            CardInfo info = cards.get(id);
            if (info != null && seat != null && seat.equals(info.owner) && key.equals(info.nameKey)) {
                return id;
            }
        }
        return null;
    }

    /** For one seat: commander id -> damage that commander has dealt to it. */
    public Map<UUID, Integer> commanderDamageTo(String seat) {
        Map<UUID, Integer> out = new LinkedHashMap<>();
        for (Map.Entry<UUID, Map<String, Integer>> e : commanderDamage.entrySet()) {
            Integer n = e.getValue().get(seat);
            if (n != null && n > 0) {
                out.put(e.getKey(), n);
            }
        }
        return out;
    }

    public List<UUID> commanderIds() {
        return new ArrayList<>(commanders);
    }
}
