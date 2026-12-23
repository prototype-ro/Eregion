package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.eregion.play.bridge.Table.SeatMeta;
import mage.MageInt;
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
            if (c instanceof StackAbilityView) {
                continue;
            }
            if (c.isFaceDown()) {
                // Whose it is, for as long as it is on the stack (see stackObject); never what it is.
                k.faceDownSpell(c.getId(), t.seatOfName(gv.getPriorityPlayerName()));
            } else {
                k.spell(c.getId(), c.getName(), t.seatOfName(gv.getPriorityPlayerName()));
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
            JsonObject seat = seat(t, viewer, gv, players.get(i));
            // Where each player is with their opening hand, for everyone to see while hands are decided.
            String id = seat.has("id") && !seat.get("id").isJsonNull() ? seat.get("id").getAsString() : null;
            // A seat sees its own decision at once; the others see it in the engine's turn order (CR 103.5).
            JsonObject pre = pregame && !over && id != null
                    ? (id.equals(viewer) && t.pregameOwn.containsKey(id) ? t.pregameOwn.get(id) : t.pregame.get(id)) : null;
            seat.add("pregame", pre == null ? JsonNull.INSTANCE : pre.deepCopy());
            seats.add(seat);
        }
        s.add("seats", seats);
        // CR 103.1: who takes the first turn, known before the mulligans (read from the game log).
        addNullable(s, "startingSeat", t.startingSeat);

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
        // Day and night are not in XMage's views; the bridge reads them from the game log ("It has become night").
        addNullable(s, "dayNight", t.dayNight);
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
        s.addProperty("monarch", p.isMonarch());
        s.addProperty("initiative", p.isInitiative());
        s.add("designations", designations(p));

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
                command.add(commandObject(t, co, seatId, gv));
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

    /** The player's other designations by XMage's name ("City's Blessing"); the monarch and the initiative have their own fields. */
    static JsonArray designations(PlayerView p) {
        JsonArray out = new JsonArray();
        if (p.getDesignationNames() != null) {
            for (String name : p.getDesignationNames()) {
                String plain = name == null ? "" : Texts.plain(name).trim();
                if (!plain.isEmpty() && !plain.equalsIgnoreCase("Monarch") && !plain.equalsIgnoreCase("The Monarch")
                        && !plain.equalsIgnoreCase("Initiative") && !plain.equalsIgnoreCase("The Initiative")) {
                    boolean seen = false;
                    for (JsonElement e : out) {
                        seen |= e.getAsString().equals(plain);
                    }
                    if (!seen) {
                        out.add(plain);
                    }
                }
            }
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
                image = tokenImage(t, owner, p);
            } else if (p.isCopy()) {
                image = t.images.peek(owner, p.getName(), p.getExpansionSetCode(), p.getCardNumber());
            } else {
                image = t.images.imageFor(owner, p.getId().toString(), realName(t, p), p.getExpansionSetCode(), p.getCardNumber());
            }
            if (image == null && !p.isToken()) {
                // A clone of another seat's card, a meld result: no deck entry of the owner has it. Any seat's deck
                // art for that name, else the card's printing (as for tokens that copy a card).
                image = cardImageAnywhere(t, owner, p);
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

    /**
     * A token's picture. A token that copies a card a deck holds shows that deck entry's picture; any other token
     * Scryfall's printing of it (TokenArt), looked up by name and set, or none while that is on its way.
     */
    static JsonObject tokenImage(Table t, String owner, CardView c) {
        String name = c.getName();
        if (name == null || name.isBlank()) {
            return null;
        }
        if (owner != null && t.images.seatHasName(owner, name)) {
            return t.images.peek(owner, name, c.getExpansionSetCode(), c.getCardNumber());
        }
        String only = t.onlySeatWithCard(name);
        if (only != null) {
            return t.images.peek(only, name, c.getExpansionSetCode(), c.getCardNumber());
        }
        // A token that copies a card nobody's deck holds is that card; anything else is a token printing.
        boolean card = c.isOriginalACopy() || (c instanceof PermanentView pv && pv.isCopy()) || CardCatalog.byName(name) != null && !name.toLowerCase(java.util.Locale.ROOT).endsWith(" token");
        boolean pt = c.isCreature() || c.showPT();
        return t.tokenArt.image(t.tokenStyle(owner), new TokenArt.Want(card ? "card" : "token", name, c.getExpansionSetCode(),
                pt ? emptyToNull(c.getPower()) : null, pt ? emptyToNull(c.getToughness()) : null, colors(c)));
    }

    /**
     * A battle's defense in the loyalty field (the protocol has no field of its own for it): its defense counters on
     * the battlefield, else the printed defense. XMage's loyalty of a battle is "0".
     */
    static String battleDefense(CardView c) {
        if (c.getCounters() != null) {
            for (CounterView cv : c.getCounters()) {
                if ("defense".equalsIgnoreCase(cv.getName())) {
                    return String.valueOf(cv.getCount());
                }
            }
        }
        String printed = emptyToNull(c.getDefense());
        return printed != null && !printed.equals("0") ? printed : emptyToNull(c.getStartingDefense());
    }

    /** A card's picture from any seat's deck that has its name, else its printing by name (TokenArt, kind "card"). */
    static JsonObject cardImageAnywhere(Table t, String owner, CardView c) {
        String name = c.getName();
        if (name == null || name.isBlank()) {
            return null;
        }
        if (owner != null && t.images.seatHasName(owner, name)) {
            JsonObject own = t.images.peek(owner, name, c.getExpansionSetCode(), c.getCardNumber());
            if (own != null) {
                return own;
            }
        }
        String only = t.onlySeatWithCard(name);
        if (only != null) {
            JsonObject theirs = t.images.peek(only, name, c.getExpansionSetCode(), c.getCardNumber());
            if (theirs != null) {
                return theirs;
            }
        }
        boolean pt = c.isCreature() || c.showPT();
        return t.tokenArt.image(t.tokenStyle(owner), new TokenArt.Want("card", name, c.getExpansionSetCode(),
                pt ? emptyToNull(c.getPower()) : null, pt ? emptyToNull(c.getToughness()) : null, colors(c)));
    }

    /** The object's colours as letters in WUBRG order, "" for colourless. */
    static String colors(CardView c) {
        mage.ObjectColor color = c.getColor();
        if (color == null) {
            return "";
        }
        return (color.isWhite() ? "W" : "") + (color.isBlue() ? "U" : "") + (color.isBlack() ? "B" : "")
                + (color.isRed() ? "R" : "") + (color.isGreen() ? "G" : "");
    }

    private static JsonObject stackObject(Table t, String viewer, GameView gv, CardView c) {
        Knowledge k = t.knowledge;
        if (c instanceof StackAbilityView sa) {
            CardView source = sa.getSourceCard();
            UUID sourceId = source == null ? null : source.getId();
            String controller = sourceId == null ? null : k.controllerOf(sourceId);
            String knownController = controller;
            String owner = sourceId == null ? null : k.ownerOf(sourceId);
            if (controller == null) {
                controller = fallbackSeat(t, gv);
            }
            if (owner == null) {
                owner = controller;
            }
            JsonObject image = null;
            // The registry knows the card behind every id from its owner's view: a face-down source's picture goes
            // to its controller only, or the ability would show everyone what the hidden card is.
            if (source != null && !source.isToken() && k.ownerOf(sourceId) != null
                    && abilityImageShown(source.isFaceDown(), viewer, knownController)) {
                image = t.images.imageFor(owner, sourceId.toString(), source.getName(), source.getExpansionSetCode(), source.getCardNumber());
            }
            JsonObject o = object(t, viewer, gv, c, "ability", owner, controller, image, false, false);
            // A face-down source keeps its secret: the ability of a hidden card is just "Ability".
            o.addProperty("name", abilityName(c.getName(), source == null || source.isFaceDown() ? null : source.getName()));
            // The object the ability comes from (a permanent, a card in a graveyard...), by id: null when unknown.
            o.addProperty("source", sourceId == null ? null : t.protocolId(sourceId));
            return o;
        }
        UUID cardId = k.cardOfSpell(c.getId());
        if (cardId == null && k.ownerOf(c.getId()) != null) {
            cardId = c.getId();
        }
        String owner = cardId == null ? null : k.ownerOf(cardId);
        if (c.isFaceDown()) {
            // A spell cast face down: whose it is stays public, what it is does not. Its caster is the seat that
            // held priority when it first showed (the hint), not whoever holds priority now.
            String hinted = k.spellSeatHint(c.getId());
            String seat = owner != null ? owner : hinted != null ? hinted : fallbackSeat(t, gv);
            boolean hidden = hiddenFrom(c);
            JsonObject image = null;
            if (!hidden && seat.equals(viewer)) {
                // Its owner knows what it is and sees its own art.
                image = t.images.imageFor(seat, (cardId != null ? cardId : c.getId()).toString(), realName(t, c),
                        c.getExpansionSetCode(), c.getCardNumber());
            }
            return object(t, viewer, gv, c, "spell", seat, seat, image, false, hidden);
        }
        if (owner != null) {
            JsonObject image = t.images.imageFor(owner, cardId.toString(), c.getName(), c.getExpansionSetCode(), c.getCardNumber());
            return object(t, viewer, gv, c, "spell", owner, owner, image, k.isCommander(cardId), false);
        }
        // Not matched to a card (its owner's view has not arrived yet, a copy of a spell, a card
        // nobody saw before it was cast): the owner is a guess. The seat that held priority when
        // the spell first showed is its caster in nearly every case, and the guess stays the same
        // while the spell is on the stack; it counts when that seat's deck has a card of the name.
        // Otherwise the one seat whose deck has the name, otherwise whoever holds priority now.
        String hint = k.spellSeatHint(c.getId());
        String seat = hint != null && t.images.seatHasName(hint, c.getName()) ? hint : t.onlySeatWithCard(c.getName());
        if (seat == null) {
            String anyone = hint != null ? hint : fallbackSeat(t, gv);
            return object(t, viewer, gv, c, "spell", anyone, anyone, null, false, false);
        }
        // That seat's commander of this name is the card itself, with its own picture; a copy of
        // a commander spell is not the commander.
        UUID commander = c.isOriginalACopy() ? null : k.commanderNamed(seat, c.getName());
        JsonObject image = commander != null
                ? t.images.imageFor(seat, commander.toString(), c.getName(), c.getExpansionSetCode(), c.getCardNumber())
                : t.images.peek(seat, c.getName(), c.getExpansionSetCode(), c.getCardNumber());
        return object(t, viewer, gv, c, "spell", seat, seat, image, commander != null, false);
    }

    /**
     * Whether an ability on the stack shows its source's picture to this viewer: always for a face-up source; for a
     * face-down one only to the seat known to control it.
     */
    static boolean abilityImageShown(boolean sourceFaceDown, String viewer, String sourceController) {
        return !sourceFaceDown || (viewer != null && viewer.equals(sourceController));
    }

    /**
     * The name of an ability on the stack. XMage calls every one of them "Ability"; a player
     * reads "Mishra's Factory ability". Any other name XMage gives is kept.
     */
    static String abilityName(String engineName, String sourceName) {
        boolean generic = engineName == null || engineName.isBlank() || engineName.trim().equalsIgnoreCase("Ability");
        if (!generic) {
            return engineName;
        }
        return sourceName == null || sourceName.isBlank() ? "Ability" : sourceName.trim() + " ability";
    }

    /**
     * The base value of a power or toughness, or null when the engine cannot tell.
     * XMage sends each card view the object's own MageInt ("original" power and toughness):
     * its value is the number shown, its modified base value is what the object would have with
     * no counters and no "gets +N/+N" (for a copy the copied values, for a transformed card the
     * face that is up, for a token what it was made with). XMage's own client colours the
     * numbers by comparing the two. A card whose printed value is not a number ("*", "1+*")
     * has no base to compare with: the engine keeps the computed value there, so the card is
     * told apart by its characteristic-defining ability and both of its values are sent as null.
     *
     * @param current  the value shown, as the view gives it
     * @param original the view's MageInt for it, null when the view has none
     * @param star     the card of this name defines its own power or toughness ("*")
     */
    static String basePT(String current, MageInt original, boolean star) {
        if (original == null || star || !isNumber(current)) {
            return null;
        }
        int base = original.getModifiedBaseValue();
        return base == Integer.MIN_VALUE ? null : Integer.toString(base);       // MageInt.EmptyMageInt
    }

    private static boolean isNumber(String s) {
        return s != null && s.matches("-?\\d+");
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
        o.addProperty("rulesText", hidden ? "" : rules(t, c.getRules(), c.isFaceDown() ? realName(t, c) : thisName(c)));
        boolean pt = !hidden && (c.isCreature() || c.showPT());
        // A face-down permanent or spell is a 2/2 creature for everyone (CR 708.2), hidden or not: its current power
        // and toughness (XMage's view of it carries the face-down 2/2 with any changes), else 2/2.
        boolean faceDown22 = c.isFaceDown() && (c instanceof PermanentView || "spell".equals(kind));
        if (faceDown22) {
            pt = false;
            o.addProperty("power", java.util.Objects.requireNonNullElse(emptyToNull(c.getPower()), "2"));
            o.addProperty("toughness", java.util.Objects.requireNonNullElse(emptyToNull(c.getToughness()), "2"));
        } else {
            addNullable(o, "power", pt ? emptyToNull(c.getPower()) : null);
            addNullable(o, "toughness", pt ? emptyToNull(c.getToughness()) : null);
        }
        boolean star = pt && c.getOriginalPower() != null && CardCatalog.hasStarPT(c.getName());
        addNullable(o, "basePower", pt ? basePT(c.getPower(), c.getOriginalPower(), star) : null);
        addNullable(o, "baseToughness", pt ? basePT(c.getToughness(), c.getOriginalToughness(), star) : null);
        addNullable(o, "loyalty", hidden ? null : c.isBattle() ? battleDefense(c) : emptyToNull(c.getLoyalty()));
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
        boolean canAct = gv.getCanPlayObjects() != null && gv.getCanPlayObjects().containsObject(c.getId());
        o.addProperty("canAct", canAct);
        addActions(t, o, gv, c.getId(), canAct);
        if (!hidden && !c.isFaceDown()) {
            addOtherFace(t, o, c);
        }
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

    /** What a command object is, for its type line: an emblem (the Ring is one), a dungeon or a plane. */
    static String commandType(CommandObjectView co) {
        if (co instanceof mage.view.DungeonView) {
            return "Dungeon";
        }
        if (co instanceof mage.view.PlaneView) {
            return "Plane";
        }
        if (co instanceof mage.view.EmblemView) {
            return "Emblem";
        }
        return "";
    }

    /**
     * An emblem, dungeon or plane: named as XMage names it, its type in the type line, its text as XMage writes it
     * (a dungeon's rooms, the Ring's abilities so far), and Scryfall's printing of it as its picture when one is found.
     */
    private static JsonObject commandObject(Table t, CommandObjectView co, String seat, GameView gv) {
        JsonObject o = new JsonObject();
        String type = commandType(co);
        String name = nullToEmpty(co.getName());
        o.addProperty("id", co.getId().toString());
        o.addProperty("name", name);
        o.addProperty("faceDown", false);
        o.addProperty("kind", "emblem");
        o.addProperty("typeLine", type);
        o.addProperty("manaCost", "");
        o.addProperty("rulesText", co.getRules() == null ? "" : t.display(String.join("\n", co.getRules())));
        o.add("power", JsonNull.INSTANCE);
        o.add("toughness", JsonNull.INSTANCE);
        o.add("basePower", JsonNull.INSTANCE);
        o.add("baseToughness", JsonNull.INSTANCE);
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
        JsonObject image = name.isBlank() ? null : t.tokenArt.image(t.tokenStyle(seat), new TokenArt.Want(
                type.equals("Dungeon") ? "dungeon" : "emblem", name, co.getExpansionSetCode(), null, null, null));
        o.add("image", image == null ? JsonNull.INSTANCE : image);
        boolean canAct = gv.getCanPlayObjects() != null && gv.getCanPlayObjects().containsObject(co.getId());
        o.addProperty("canAct", canAct);
        addActions(t, o, gv, co.getId(), canAct);
        return o;
    }

    /**
     * What the viewer can do with an object right now, as XMage lists it (its playable abilities: "Cast X",
     * "{T}: Add {G}.", an activated ability's text). Only for objects the viewer can act with; the key goes back as
     * the {@code ability} of an {@code act} answer.
     */
    static void addActions(Table t, JsonObject o, GameView gv, UUID id, boolean canAct) {
        if (!canAct || gv.getCanPlayObjects() == null) {
            return;
        }
        mage.players.PlayableObjectStats stats = gv.getCanPlayObjects().getStats(id);
        if (stats == null) {
            return;
        }
        String name = o.has("name") && !o.get("name").isJsonNull() ? o.get("name").getAsString() : "";
        String rules = o.has("rulesText") && !o.get("rulesText").isJsonNull() ? o.get("rulesText").getAsString() : "";
        JsonArray actions = new JsonArray();
        for (Map.Entry<UUID, String> p : playableAbilities(stats)) {
            JsonObject a = new JsonObject();
            a.addProperty("key", p.getKey().toString());
            a.addProperty("label", actionLabel(t.display(p.getValue()), name, rules));
            actions.add(a);
        }
        if (!actions.isEmpty()) {
            o.add("actions", actions);
        }
    }

    private static final String[] PLAYABLE_GROUPS = {"basicManaAbilities", "basicPlayAbilities", "basicCastAbilities", "other"};

    /**
     * An object's playable abilities as (ability id, text) pairs, each pair read from the same XMage record. XMage's
     * own getters cannot be zipped: getPlayableAbilityNames sorts the texts within each group while
     * getPlayableAbilityIds keeps the ids in their first order, so the n-th name is not the n-th id's (an act on
     * Hanweir Battlements' second ability ran its first). The records sit in package-private lists, read here by
     * reflection, in XMage's group order and sorted by text within a group as XMage shows them. Should the lists
     * ever be unreadable, the old pairing by position is the fallback.
     */
    static List<Map.Entry<UUID, String>> playableAbilities(mage.players.PlayableObjectStats stats) {
        List<Map.Entry<UUID, String>> out = new ArrayList<>();
        try {
            for (String group : PLAYABLE_GROUPS) {
                java.lang.reflect.Field f = mage.players.PlayableObjectStats.class.getDeclaredField(group);
                f.setAccessible(true);
                List<?> records = (List<?>) f.get(stats);
                if (records == null) {
                    continue;
                }
                List<Map.Entry<UUID, String>> part = new ArrayList<>();
                for (Object r : records) {
                    java.lang.reflect.Field idField = r.getClass().getDeclaredField("id");
                    java.lang.reflect.Field valueField = r.getClass().getDeclaredField("value");
                    idField.setAccessible(true);
                    valueField.setAccessible(true);
                    UUID abilityId = (UUID) idField.get(r);
                    String value = (String) valueField.get(r);
                    if (abilityId != null) {
                        part.add(Map.entry(abilityId, value == null ? "" : value));
                    }
                }
                part.sort(Map.Entry.comparingByValue());
                out.addAll(part);
            }
            return out;
        } catch (ReflectiveOperationException | RuntimeException e) {
            out.clear();
            List<UUID> ids = stats.getPlayableAbilityIds();
            List<String> names = stats.getPlayableAbilityNames();
            for (int i = 0; i < Math.min(ids.size(), names.size()); i++) {
                out.add(Map.entry(ids.get(i), names.get(i)));
            }
            return out;
        }
    }

    /**
     * An action's label as a player reads it: XMage's text with "{this}" as the card's name, and in full where XMage
     * cut it at 50 characters ("...") and the object's rules text has the whole line.
     */
    static String actionLabel(String text, String cardName, String rulesText) {
        boolean named = cardName != null && !cardName.isBlank();
        String label = named ? text.replace("{this}", cardName) : text;
        if (label.endsWith("...") && rulesText != null && !rulesText.isBlank()) {
            String head = label.substring(0, label.length() - 3).trim();
            // XMage may cut inside "{this}" ("...control {thi..."): matched up to the cut name.
            int brace = head.lastIndexOf('{');
            if (brace >= 0 && head.indexOf('}', brace) < 0 && "{this}".startsWith(head.substring(brace))) {
                head = head.substring(0, brace).trim();
            }
            for (String line : rulesText.split("\n")) {
                String whole = named ? line.trim().replace("{this}", cardName) : line.trim();
                if (!head.isEmpty() && whole.startsWith(head)) {
                    return whole;
                }
            }
        }
        return label;
    }

    /**
     * The face of a two-faced card that is not showing, as text: a transforming card, a modal double-faced card, an
     * adventurer's or a flip card's other half. Absent when XMage gives no second face or the object is hidden.
     */
    static void addOtherFace(Table t, JsonObject o, CardView c) {
        CardView other = c.getSecondCardFace();
        if (other == null || other.getName() == null || other.getName().isBlank()
                || Texts.nameKey(other.getName()).equals(Texts.nameKey(nullToEmpty(c.getName())))) {
            return;
        }
        JsonObject f = new JsonObject();
        f.addProperty("name", other.getName());
        f.addProperty("typeLine", Texts.clean(nullToEmpty(other.getTypeText())));
        f.addProperty("manaCost", nullToEmpty(other.getManaCostStr()));
        f.addProperty("rulesText", rules(t, other.getRules(), other.getName()));
        boolean pt = other.isCreature() || other.showPT();
        addNullable(f, "power", pt ? emptyToNull(other.getPower()) : null);
        addNullable(f, "toughness", pt ? emptyToNull(other.getToughness()) : null);
        addNullable(f, "loyalty", emptyToNull(other.getLoyalty()));
        o.add("otherFace", f);
    }

    private static String rules(Table t, List<String> rules, String name) {
        return rules == null ? "" : Texts.withThis(t.display(String.join("\n", rules)), name);
    }

    /** The name "{this}" stands for in an object's text: its own, or for an ability its source's (none when hidden). */
    static String thisName(CardView c) {
        if (c instanceof StackAbilityView sa) {
            CardView source = sa.getSourceCard();
            return source == null || source.isFaceDown() ? null : source.getName();
        }
        return c.isFaceDown() ? null : c.getName();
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
