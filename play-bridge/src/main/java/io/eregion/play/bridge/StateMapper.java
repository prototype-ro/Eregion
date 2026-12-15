package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.eregion.play.bridge.Table.SeatMeta;
import mage.constants.TurnPhase;
import mage.view.CardView;
import mage.view.CardsView;
import mage.view.CombatGroupView;
import mage.view.CommandObjectView;
import mage.view.CommanderView;
import mage.view.CounterView;
import mage.view.GameView;
import mage.view.ManaPoolView;
import mage.view.PermanentView;
import mage.view.PlayerView;
import mage.view.StackAbilityView;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** XMage's GameView for one player to the protocol's TableState for that seat. */
public final class StateMapper {

    private StateMapper() {
    }

    // ------------------------------------------------------------------ learning

    /**
     * Feeds one seat's view into the room's knowledge. Returns true when something was learned
     * that may change what the other seats were shown.
     */
    public static boolean learn(Table t, String viewer, GameView gv) {
        Knowledge k = t.knowledge;
        k.beginView(viewer);
        for (PlayerView p : gv.getPlayers()) {
            String seat = seatOf(t, p);
            for (PermanentView perm : p.getBattlefield().values()) {
                if (!perm.isToken()) {
                    String owner = t.seatOfName(perm.getNameOwner());
                    String controller = t.seatOfName(perm.getNameController());
                    k.card(perm.getId(), knownName(perm), owner != null ? owner : seat, controller != null ? controller : seat, false);
                }
                if (k.isCommander(perm.getId())) {
                    learnCommanderDamage(t, perm.getId(), perm.getRules());
                }
            }
            for (CardView c : p.getGraveyard().values()) {
                k.card(c.getId(), knownName(c), seat, null, false);
            }
            for (CardView c : p.getExile().values()) {
                // XMage lists a card under the player who holds it in exile, who is not always its
                // owner (a card exiled from another player's library to be played). A known owner
                // stays; an unknown one is read from the decks.
                String owner = k.ownerOf(c.getId());
                if (owner == null) {
                    owner = seat;
                    if (!c.isFaceDown() && c.getName() != null && !t.images.seatHasName(seat, c.getName())) {
                        String only = t.onlySeatWithCard(c.getName());
                        owner = only != null ? only : seat;
                    }
                }
                k.card(c.getId(), knownName(c), owner, null, false);
            }
            for (CommandObjectView co : p.getCommandObjectList()) {
                if (co instanceof CommanderView cv) {
                    k.card(cv.getId(), cv.getName(), seat, null, true);
                    learnCommanderDamage(t, cv.getId(), cv.getRules());
                }
            }
        }
        for (CardView c : gv.getMyHand().values()) {
            k.card(c.getId(), knownName(c), viewer, null, false);
        }
        for (CardView c : gv.getStack().values()) {
            if (!(c instanceof StackAbilityView) && !c.isFaceDown()) {
                k.spell(c.getId(), c.getName());
            }
        }
        return k.endView();
    }

    private static void learnCommanderDamage(Table t, UUID commanderId, List<String> rules) {
        if (rules == null) {
            return;
        }
        for (String line : rules) {
            Texts.CommanderHit hit = Texts.commanderDamage(line);
            if (hit != null) {
                String seat = t.seatOfName(hit.playerName());
                if (seat != null) {
                    t.knowledge.commanderDamage(commanderId, seat, hit.damage());
                }
            }
        }
    }

    // ------------------------------------------------------------------ state

    public static JsonObject state(Table t, String viewer, GameView gv, boolean over) {
        JsonObject s = new JsonObject();
        boolean pregame = gv.getPhase() == null || gv.getStep() == null;
        s.addProperty("stage", over ? "over" : pregame ? "pregame" : "playing");
        s.addProperty("turn", pregame ? 0 : gv.getTurn());
        addNullable(s, "phase", pregame ? null : phase(gv.getPhase()));
        addNullable(s, "step", pregame ? null : gv.getStep().toString());
        addNullable(s, "activeSeat", pregame ? null : t.seatOfPlayer(gv.getActivePlayerId()));
        addNullable(s, "prioritySeat", t.seatOfName(gv.getPriorityPlayerName()));

        // XMage lists the players against the turn order (seen in every recorded game: the turn
        // passes from the last of its list to the first), so the list is sent backwards.
        JsonArray seats = new JsonArray();
        List<PlayerView> players = gv.getPlayers();
        for (int i = players.size() - 1; i >= 0; i--) {
            seats.add(seat(t, viewer, gv, players.get(i)));
        }
        s.add("seats", seats);

        JsonArray stack = new JsonArray();
        for (CardView c : gv.getStack().values()) {
            stack.add(stackObject(t, viewer, gv, c));
        }
        s.add("stack", stack);

        JsonArray combat = new JsonArray();
        for (CombatGroupView g : gv.getCombat()) {
            JsonArray blockers = new JsonArray();
            for (UUID b : g.getBlockers().keySet()) {
                blockers.add(b.toString());
            }
            if (g.getDefenderId() == null) {
                continue;       // what was attacked is gone (a planeswalker that died): the group is left out
            }
            for (UUID a : g.getAttackers().keySet()) {
                JsonObject c = new JsonObject();
                c.addProperty("attacker", a.toString());
                c.addProperty("defending", t.protocolId(g.getDefenderId()));
                c.add("blockers", blockers.deepCopy());
                combat.add(c);
            }
        }
        s.add("combat", combat);
        withoutDanglingIds(s);
        return s;
    }

    private static String phase(TurnPhase p) {
        return switch (p) {
            case BEGINNING -> "beginning";
            case PRECOMBAT_MAIN -> "main1";
            case COMBAT -> "combat";
            case POSTCOMBAT_MAIN -> "main2";
            case END -> "ending";
        };
    }

    private static String seatOf(Table t, PlayerView p) {
        String seat = t.seatOfPlayer(p.getPlayerId());
        return seat != null ? seat : t.seatOfName(p.getName());
    }

    private static JsonObject seat(Table t, String viewer, GameView gv, PlayerView p) {
        String seatId = seatOf(t, p);
        SeatMeta meta = t.seat(seatId);
        JsonObject s = new JsonObject();
        s.addProperty("id", seatId);
        s.addProperty("name", meta == null ? p.getName() : meta.displayName);
        addNullable(s, "userId", meta == null ? null : meta.userId);
        s.addProperty("connected", meta != null && meta.connected);
        s.addProperty("lost", p.hasLeft());
        s.addProperty("life", p.getLife());
        s.add("counters", counters(p.getCounters()));

        JsonObject cd = new JsonObject();
        // Keyed "<owner seat of the dealing commander>:<its card name>": stable while object ids change.
        for (Map.Entry<UUID, Integer> e : t.knowledge.commanderDamageTo(seatId).entrySet()) {
            String key = t.knowledge.ownerOf(e.getKey()) + ":" + t.knowledge.nameOf(e.getKey());
            cd.addProperty(key, e.getValue() + (cd.has(key) ? cd.get(key).getAsInt() : 0));
        }
        s.add("commanderDamage", cd);

        ManaPoolView pool = p.getManaPool();
        JsonObject mana = new JsonObject();
        mana.addProperty("W", pool.getWhite());
        mana.addProperty("U", pool.getBlue());
        mana.addProperty("B", pool.getBlack());
        mana.addProperty("R", pool.getRed());
        mana.addProperty("G", pool.getGreen());
        mana.addProperty("C", pool.getColorless());
        s.add("manaPool", mana);

        // A player who left the game has no cards in it; XMage keeps the old count.
        s.addProperty("handCount", p.hasLeft() ? 0 : p.getHandCount());
        s.addProperty("libraryCount", p.getLibraryCount());
        addNullable(s, "sleeve", meta == null ? null : meta.sleeve);
        addNullable(s, "playmat", meta == null ? null : meta.playmat);

        if (seatId != null && seatId.equals(viewer)) {
            JsonArray hand = new JsonArray();
            for (CardView c : gv.getMyHand().values()) {
                hand.add(card(t, viewer, gv, c, "card", seatId, seatId));
            }
            s.add("hand", hand);
        } else {
            s.add("hand", JsonNull.INSTANCE);
        }

        JsonArray battlefield = new JsonArray();
        for (PermanentView perm : p.getBattlefield().values()) {
            battlefield.add(permanent(t, viewer, gv, perm, seatId));
        }
        s.add("battlefield", battlefield);

        s.add("graveyard", zone(t, viewer, gv, p.getGraveyard(), seatId));
        s.add("exile", zone(t, viewer, gv, p.getExile(), seatId));

        JsonArray command = new JsonArray();
        for (CommandObjectView co : p.getCommandObjectList()) {
            if (co instanceof CardView cv) {
                JsonObject o = card(t, viewer, gv, cv, "card", seatId, seatId);
                command.add(o);
            } else {
                command.add(commandObject(co, seatId, gv));
            }
        }
        s.add("command", command);
        return s;
    }

    private static JsonArray zone(Table t, String viewer, GameView gv, CardsView cards, String seatId) {
        JsonArray out = new JsonArray();
        for (CardView c : cards.values()) {
            out.add(card(t, viewer, gv, c, "card", seatId, seatId));
        }
        return out;
    }

    private static JsonObject counters(List<CounterView> list) {
        JsonObject o = new JsonObject();
        if (list != null) {
            for (CounterView c : list) {
                o.addProperty(c.getName(), c.getCount());
            }
        }
        return o;
    }

    /**
     * An id in attachedTo or targets always names a seat or an object of the same state.
     * XMage can name something the viewer is not shown (an Aura in the moment its creature is
     * between zones, a target in a hidden zone): attachedTo then becomes null and the target is
     * left out.
     */
    static void withoutDanglingIds(JsonObject state) {
        Set<String> known = new HashSet<>();
        List<JsonObject> objects = new ArrayList<>();
        for (JsonElement seat : state.getAsJsonArray("seats")) {
            JsonObject s = seat.getAsJsonObject();
            known.add(s.get("id").getAsString());
            for (String zone : new String[]{"hand", "battlefield", "graveyard", "exile", "command"}) {
                if (s.has(zone) && s.get(zone).isJsonArray()) {
                    s.getAsJsonArray(zone).forEach(o -> objects.add(o.getAsJsonObject()));
                }
            }
        }
        state.getAsJsonArray("stack").forEach(o -> objects.add(o.getAsJsonObject()));
        for (JsonObject o : objects) {
            known.add(o.get("id").getAsString());
        }
        for (JsonObject o : objects) {
            if (o.has("attachedTo") && !o.get("attachedTo").isJsonNull() && !known.contains(o.get("attachedTo").getAsString())) {
                o.add("attachedTo", JsonNull.INSTANCE);
            }
            if (o.has("targets") && o.get("targets").isJsonArray()) {
                JsonArray targets = o.getAsJsonArray("targets");
                for (int i = targets.size() - 1; i >= 0; i--) {
                    if (!known.contains(targets.get(i).getAsString())) {
                        targets.remove(i);
                    }
                }
            }
        }
    }

    private static String visibleName(CardView c) {
        return c.getName() == null ? "" : c.getName();
    }

    /** The card's own name, or null while it is face down (XMage then names it "Morph", "Foretell: X"...). */
    private static String knownName(CardView c) {
        return c.isFaceDown() ? null : c.getName();
    }

    /**
     * Whether a face-down object is hidden from the viewer. XMage decides who may look and
     * shows it in the name: "Morph" or "Foretell" to those who may not, "Morph: Gathan Raiders"
     * to those who may (and to everyone once the game has ended). A hidden object is sent with
     * no name, no text and no image; the image matters most, because the bridge knows the card
     * behind every id from its owner's view.
     */
    static boolean hiddenFrom(CardView c) {
        return c.isFaceDown() && !visibleName(c).contains(": ");
    }

    // ------------------------------------------------------------------ objects

    /** A card in a zone that is not the battlefield or the stack (hand, graveyard, exile, command, shown cards). */
    public static JsonObject card(Table t, String viewer, GameView gv, CardView c, String kind, String owner, String controller) {
        String known = t.knowledge.ownerOf(c.getId());
        String ownerSeat = known != null ? known : owner;
        boolean hidden = hiddenFrom(c);
        JsonObject image = hidden || ownerSeat == null || c.isToken() ? null
                : t.images.imageFor(ownerSeat, c.getId().toString(), realName(t, c), c.getExpansionSetCode(), c.getCardNumber());
        return object(t, viewer, gv, c, kind, ownerSeat, controller != null ? controller : ownerSeat, image,
                !hidden && t.knowledge.isCommander(c.getId()), hidden);
    }

    /** A card the engine shows in a prompt (library search, revealed cards); the owner is worked out from what is known. */
    public static JsonObject shownCard(Table t, String viewer, GameView gv, CardView c) {
        String owner = t.knowledge.ownerOf(c.getId());
        if (owner == null) {
            owner = t.images.seatHasName(viewer, c.getName()) ? viewer : t.onlySeatWithCard(c.getName());
        }
        if (c instanceof mage.view.AbilityView av) {
            // A triggered ability to order: named after its source and drawn with the source's image.
            CardView src = av.getSourceCard();
            UUID srcId = src == null ? null : src.getId();
            String srcOwner = srcId == null ? null : t.knowledge.ownerOf(srcId);
            String controller = srcId == null ? null : t.knowledge.controllerOf(srcId);
            if (controller == null) {
                controller = viewer;
            }
            JsonObject image = srcOwner == null || src.isToken() ? null
                    : t.images.imageFor(srcOwner, srcId.toString(), src.getName(), src.getExpansionSetCode(), src.getCardNumber());
            JsonObject o = object(t, viewer, gv, c, "ability", srcOwner != null ? srcOwner : controller, controller, image, false, false);
            if (src != null && src.getName() != null && !src.getName().isEmpty()) {
                o.addProperty("name", src.getName());
            }
            return o;
        }
        boolean ability = c.isAbility();
        if (ability || owner == null) {
            return object(t, viewer, gv, c, ability ? "ability" : "card", owner != null ? owner : viewer,
                    owner != null ? owner : viewer, null, false, false);
        }
        return card(t, viewer, gv, c, "card", owner, owner);
    }

    private static JsonObject permanent(Table t, String viewer, GameView gv, PermanentView p, String zoneSeat) {
        String owner = t.seatOfName(p.getNameOwner());
        String controller = t.seatOfName(p.getNameController());
        if (controller == null) {
            controller = zoneSeat;
        }
        if (owner == null) {
            owner = controller;
        }
        boolean hidden = p.isFaceDown() && (!controller.equals(viewer) || hiddenFrom(p));
        JsonObject image = null;
        if (!hidden) {
            if (p.isToken()) {
                image = null;                                   // tokens: no image yet
            } else if (p.isCopy()) {
                image = t.images.peek(owner, p.getName(), p.getExpansionSetCode(), p.getCardNumber());
            } else {
                image = t.images.imageFor(owner, p.getId().toString(), realName(t, p), p.getExpansionSetCode(), p.getCardNumber());
            }
        }
        JsonObject o = object(t, viewer, gv, p, p.isToken() ? "token" : "card", owner, controller, image,
                !hidden && t.knowledge.isCommander(p.getId()), hidden);
        o.addProperty("tapped", p.isTapped());
        o.addProperty("summoningSick", p.hasSummoningSickness());
        o.addProperty("damage", p.getDamage());
        addNullable(o, "attachedTo", p.getAttachedTo() == null ? null : p.getAttachedTo().toString());
        return o;
    }

    private static JsonObject stackObject(Table t, String viewer, GameView gv, CardView c) {
        Knowledge k = t.knowledge;
        if (c instanceof StackAbilityView sa) {
            CardView source = sa.getSourceCard();
            UUID sourceId = source == null ? null : source.getId();
            String controller = sourceId == null ? null : k.controllerOf(sourceId);
            String owner = sourceId == null ? null : k.ownerOf(sourceId);
            if (controller == null) {
                controller = fallbackSeat(t, gv);
            }
            if (owner == null) {
                owner = controller;
            }
            JsonObject image = null;
            if (source != null && !source.isToken() && k.ownerOf(sourceId) != null) {
                image = t.images.imageFor(owner, sourceId.toString(), source.getName(), source.getExpansionSetCode(), source.getCardNumber());
            }
            JsonObject o = object(t, viewer, gv, c, "ability", owner, controller, image, false, false);
            if (source != null && (c.getName() == null || c.getName().isEmpty())) {
                o.addProperty("name", source.getName());
            }
            return o;
        }
        UUID cardId = k.cardOfSpell(c.getId());
        if (cardId == null && k.ownerOf(c.getId()) != null) {
            cardId = c.getId();
        }
        String owner = cardId == null ? null : k.ownerOf(cardId);
        if (c.isFaceDown()) {
            // A spell cast face down: whose it is stays public, what it is does not.
            String seat = owner != null ? owner : fallbackSeat(t, gv);
            return object(t, viewer, gv, c, "spell", seat, seat, null, false, hiddenFrom(c));
        }
        JsonObject image;
        if (owner != null) {
            image = t.images.imageFor(owner, cardId.toString(), c.getName(), c.getExpansionSetCode(), c.getCardNumber());
        } else {
            // Not matched to a card yet (or a copy of a spell): the owner is a guess, see README "contract gaps".
            String only = t.onlySeatWithCard(c.getName());
            owner = only != null ? only : fallbackSeat(t, gv);
            image = only == null ? null : t.images.peek(only, c.getName(), c.getExpansionSetCode(), c.getCardNumber());
        }
        return object(t, viewer, gv, c, "spell", owner, owner, image, cardId != null && k.isCommander(cardId), false);
    }

    private static String fallbackSeat(Table t, GameView gv) {
        String seat = t.seatOfName(gv.getPriorityPlayerName());
        if (seat == null) {
            seat = t.seatOfPlayer(gv.getActivePlayerId());
        }
        if (seat == null && !t.seats().isEmpty()) {
            seat = t.seats().get(0).id;
        }
        return seat;
    }

    private static JsonObject object(Table t, String viewer, GameView gv, CardView c, String kind, String owner,
                                     String controller, JsonObject image, boolean commander, boolean hidden) {
        JsonObject o = new JsonObject();
        o.addProperty("id", c.getId().toString());
        o.addProperty("name", hidden ? "" : visibleName(c));
        o.addProperty("faceDown", c.isFaceDown());
        o.addProperty("kind", kind);
        o.addProperty("typeLine", hidden ? "" : Texts.clean(nullToEmpty(c.getTypeText())));
        o.addProperty("manaCost", hidden ? "" : nullToEmpty(c.getManaCostStr()));
        o.addProperty("rulesText", hidden ? "" : rules(t, c.getRules()));
        boolean pt = !hidden && (c.isCreature() || c.showPT());
        addNullable(o, "power", pt ? emptyToNull(c.getPower()) : null);
        addNullable(o, "toughness", pt ? emptyToNull(c.getToughness()) : null);
        addNullable(o, "loyalty", hidden ? null : emptyToNull(c.getLoyalty()));
        o.addProperty("owner", owner);
        o.addProperty("controller", controller);
        o.addProperty("tapped", false);
        o.addProperty("summoningSick", false);
        o.add("counters", counters(c.getCounters()));
        o.addProperty("damage", 0);
        o.add("attachedTo", JsonNull.INSTANCE);
        JsonArray targets = new JsonArray();
        if (c.getTargets() != null) {
            for (UUID target : c.getTargets()) {
                targets.add(t.protocolId(target));
            }
        }
        o.add("targets", targets);
        o.addProperty("isCommander", commander);
        o.add("image", hidden || image == null ? JsonNull.INSTANCE : image);
        o.addProperty("canAct", gv.getCanPlayObjects() != null && gv.getCanPlayObjects().containsObject(c.getId()));
        return o;
    }

    /** The name to look an image up by: the card's own name when XMage shows a face-down card as "Morph: Name". */
    private static String realName(Table t, CardView c) {
        if (!c.isFaceDown()) {
            return c.getName();
        }
        String known = t.knowledge.nameOf(c.getId());
        if (known != null && !known.isEmpty()) {
            return known;
        }
        String shown = visibleName(c);
        int colon = shown.indexOf(": ");
        return colon < 0 ? shown : shown.substring(colon + 2);
    }

    private static JsonObject commandObject(CommandObjectView co, String seat, GameView gv) {
        JsonObject o = new JsonObject();
        o.addProperty("id", co.getId().toString());
        o.addProperty("name", nullToEmpty(co.getName()));
        o.addProperty("faceDown", false);
        o.addProperty("kind", "emblem");
        o.addProperty("typeLine", "");
        o.addProperty("manaCost", "");
        o.addProperty("rulesText", co.getRules() == null ? "" : Texts.plain(String.join("\n", co.getRules())));
        o.add("power", JsonNull.INSTANCE);
        o.add("toughness", JsonNull.INSTANCE);
        o.add("loyalty", JsonNull.INSTANCE);
        o.addProperty("owner", seat);
        o.addProperty("controller", seat);
        o.addProperty("tapped", false);
        o.addProperty("summoningSick", false);
        o.add("counters", new JsonObject());
        o.addProperty("damage", 0);
        o.add("attachedTo", JsonNull.INSTANCE);
        o.add("targets", new JsonArray());
        o.addProperty("isCommander", false);
        o.add("image", JsonNull.INSTANCE);
        o.addProperty("canAct", gv.getCanPlayObjects() != null && gv.getCanPlayObjects().containsObject(co.getId()));
        return o;
    }

    private static String rules(Table t, List<String> rules) {
        return rules == null ? "" : t.display(String.join("\n", rules));
    }

    /** Ids of every object the viewer can see in a zone of the state (not the stack). */
    public static Set<UUID> visibleIds(GameView gv) {
        Set<UUID> ids = new HashSet<>(gv.getMyHand().keySet());
        for (PlayerView p : gv.getPlayers()) {
            ids.addAll(p.getBattlefield().keySet());
            ids.addAll(p.getGraveyard().keySet());
            ids.addAll(p.getExile().keySet());
            for (CommandObjectView co : p.getCommandObjectList()) {
                ids.add(co.getId());
            }
        }
        ids.addAll(gv.getStack().keySet());
        return ids;
    }

    static void addNullable(JsonObject o, String key, String value) {
        if (value == null) {
            o.add(key, JsonNull.INSTANCE);
        } else {
            o.addProperty(key, value);
        }
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static String emptyToNull(String s) {
        return s == null || s.isEmpty() ? null : s;
    }
}
