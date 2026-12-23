package io.eregion.xmage.manual;

import mage.MageObjectReference;
import mage.abilities.Ability;
import mage.abilities.common.SimpleStaticAbility;
import mage.abilities.effects.ContinuousEffect;
import mage.abilities.effects.common.CreateTokenCopyTargetEffect;
import mage.abilities.effects.common.InfoEffect;
import mage.abilities.effects.common.continuous.BecomesFaceDownCreatureEffect;
import mage.abilities.effects.common.continuous.BoostTargetEffect;
import mage.abilities.effects.common.continuous.GainControlTargetEffect;
import mage.abilities.effects.common.continuous.SetBasePowerToughnessTargetEffect;
import mage.abilities.effects.keyword.ManifestEffect;
import mage.cards.Card;
import mage.cards.CardsImpl;
import mage.cards.DoubleFacedCard;
import mage.cards.TransformingDoubleFacedCard;
import mage.cards.repository.TokenInfo;
import mage.cards.repository.TokenRepository;
import mage.cards.repository.TokenType;
import mage.constants.Duration;
import mage.constants.Zone;
import mage.counters.Counter;
import mage.counters.CounterType;
import mage.game.Game;
import mage.game.permanent.Permanent;
import mage.game.permanent.token.Token;
import mage.players.Player;
import mage.target.targetpointer.FixedTarget;
import org.apache.log4j.Logger;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Carries out one manual action on the game thread, as the game's own actions are carried out: cards change zone
 * through the player's move methods (zone-change events, replacement effects, "dies" and "leaves" triggers), counters
 * and life through the counter and life methods (their triggers fire), set power and toughness, control and face-down
 * status are continuous effects in their layers, and tokens are created as tokens. XMage's priority loop then checks
 * state-based actions.
 *
 * <p>Hidden information is checked here as well as in the bridge: only cards on the battlefield, in graveyards, face-up
 * in exile, and in the actor's own hand, own face-down exile and own command zone can be named. Libraries and the stack
 * cannot. Whether an action may touch another player's things is the bridge's business (the table's rule level).
 *
 * <p>Every action done is announced to all players ("... (manual)"); the actor gets a reply with the command's id.
 */
final class ManualActions {

    private static final Logger logger = Logger.getLogger(ManualActions.class);
    static final int MAX_COUNT = 20;
    static final int MAX_DELTA = 99;
    private static final String TAG = " (manual)";

    private ManualActions() {
    }

    static final class Refused extends Exception {
        Refused(String message) {
            super(message);
        }
    }

    static void run(Game game, Player actor, ManualCommand c) {
        int bookmark = game.bookmarkState();
        String done;
        // The engine's own lines for what the action does ("Ana loses 3 life", "puts Forest onto the Battlefield") come
        // between these two marks; the bridge leaves them out, so the action shows as its one "(manual)" line.
        game.informPlayers(ManualCommand.logMark(c.id(), true));
        try {
            done = execute(game, actor, c);
        } catch (Refused r) {
            game.informPlayers(ManualCommand.logMark(c.id(), false));
            game.removeBookmark(bookmark);
            game.informPlayer(actor, ManualCommand.reply(c.id(), false, r.getMessage()));
            return;
        } catch (RuntimeException e) {
            logger.error("Eregion manual action failed: " + c, e);
            game.informPlayers(ManualCommand.logMark(c.id(), false));
            game.restoreState(bookmark, "Eregion manual action failed");
            Player now = game.getPlayer(actor.getId());
            game.informPlayer(now != null ? now : actor, ManualCommand.reply(c.id(), false, "The engine could not do that."));
            return;
        }
        game.informPlayers(ManualCommand.logMark(c.id(), false));
        game.removeBookmark(bookmark);
        if (done != null && !done.isEmpty()) {
            game.informPlayers(done + TAG);
        }
        game.informPlayer(actor, ManualCommand.reply(c.id(), true, null));
    }

    static String execute(Game game, Player actor, ManualCommand c) throws Refused {
        return switch (c.kind()) {
            case "move" -> move(game, actor, c);
            case "tap" -> tap(game, actor, c);
            case "untapAll" -> untapAll(game, actor);
            case "counters" -> counters(game, actor, c);
            case "life" -> life(game, actor, c);
            case "pt" -> powerToughness(game, actor, c);
            case "control" -> control(game, actor, c);
            case "token" -> token(game, actor, c);
            case "face" -> face(game, actor, c);
            case "transform" -> transform(game, actor, c);
            case "flip" -> flip(game, actor, c);
            case "draw" -> draw(game, actor, c);
            case "mill" -> mill(game, actor, c);
            case "scry" -> scry(game, actor, c, false);
            case "surveil" -> scry(game, actor, c, true);
            case "shuffle" -> {
                actor.shuffleLibrary(source(game, actor, null), game);
                yield actor.getLogName() + " shuffles their library";
            }
            case "reveal" -> reveal(game, actor, c);
            default -> throw new Refused("Unknown manual action: " + c.kind());
        };
    }

    // ------------------------------------------------------------------ helpers

    /**
     * The source of every manual action: a placeholder ability controlled by the actor (XMage's own test tools use the
     * same kind of source). Its object is the card acted on; with none (life, draw, a new token) it has no object, so
     * nothing is named as the source and no hidden card (a library's top card) is ever picked.
     */
    static Ability source(Game game, Player actor, UUID objectId) {
        Ability a = new SimpleStaticAbility(Zone.OUTSIDE, new InfoEffect("Manual action"));
        a.setControllerId(actor.getId());
        if (objectId != null) {
            a.setSourceId(objectId);
        }
        return a;
    }

    /** A card the actor may name: never in a library or on the stack, never another player's hidden card. */
    static Card visibleCard(Game game, Player actor, UUID id) throws Refused {
        if (id == null) {
            throw new Refused("Choose a card.");
        }
        Zone zone = game.getState().getZone(id);
        if (zone == null) {
            throw new Refused("That card is no longer there.");
        }
        switch (zone) {
            case BATTLEFIELD -> {
                Permanent p = game.getPermanent(id);
                if (p == null) {
                    throw new Refused("That permanent is no longer there.");
                }
                return p;
            }
            case GRAVEYARD, EXILED -> {
                Card card = game.getCard(id);
                if (card == null) {
                    throw new Refused("That card is no longer there.");
                }
                if (card.isFaceDown(game) && !card.getOwnerId().equals(actor.getId())) {
                    throw new Refused("That card is face down.");
                }
                return card;
            }
            case HAND -> {
                Card card = game.getCard(id);
                if (card == null || !actor.getHand().contains(id)) {
                    throw new Refused("Only cards in your own hand can be used.");
                }
                return card;
            }
            case COMMAND -> {
                Card card = game.getCard(id);
                if (card == null || !card.getOwnerId().equals(actor.getId())) {
                    throw new Refused("Only your own commander can be moved.");
                }
                return card;
            }
            default -> throw new Refused("Cards in a library or on the stack cannot be used by hand.");
        }
    }

    static Permanent permanent(Game game, Player actor, UUID id) throws Refused {
        Card card = visibleCard(game, actor, id);
        if (!(card instanceof Permanent p)) {
            throw new Refused("That is not on the battlefield.");
        }
        return p;
    }

    static Player seat(Game game, UUID playerId) throws Refused {
        Player p = playerId == null ? null : game.getPlayer(playerId);
        if (p == null || !p.isInGame()) {
            throw new Refused("That player is not in the game.");
        }
        return p;
    }

    static int count(ManualCommand c, int min, int max) throws Refused {
        int n = c.integer("count", 1);
        if (n < min || n > max) {
            throw new Refused("Choose a number from " + min + " to " + max + ".");
        }
        return n;
    }

    /** The name the log may show: a card that was or becomes hidden is "a card". */
    static String logName(Game game, Card card, Zone from, Zone to) {
        boolean hiddenBefore = from == Zone.HAND || from == Zone.LIBRARY || card.isFaceDown(game);
        boolean hiddenAfter = to == Zone.HAND || to == Zone.LIBRARY;
        if (hiddenBefore && hiddenAfter) {
            return "a card";
        }
        return card.getLogName();
    }

    static String zoneWords(Zone zone) {
        return switch (zone) {
            case HAND -> "hand";
            case GRAVEYARD -> "graveyard";
            case EXILED -> "exile";
            case BATTLEFIELD -> "the battlefield";
            case COMMAND -> "the command zone";
            case LIBRARY -> "library";
            default -> zone.toString().toLowerCase();
        };
    }

    // ------------------------------------------------------------------ actions

    private static String move(Game game, Player actor, ManualCommand c) throws Refused {
        UUID id = c.uuid("object");
        Card card = visibleCard(game, actor, id);
        Zone from = game.getState().getZone(id);
        String to = c.get("to") == null ? "" : c.get("to");
        Zone toZone = switch (to) {
            case "hand" -> Zone.HAND;
            case "graveyard" -> Zone.GRAVEYARD;
            case "exile" -> Zone.EXILED;
            case "libraryTop", "libraryBottom" -> Zone.LIBRARY;
            case "battlefield" -> Zone.BATTLEFIELD;
            default -> throw new Refused("Unknown zone: " + to);
        };
        if (from == toZone) {
            throw new Refused("It is already there.");
        }
        String name = logName(game, card, from, toZone);
        Ability source = source(game, actor, card.getId());
        boolean tapped = c.bool("tapped");
        boolean faceDown = c.bool("faceDown");
        boolean back = c.bool("back");
        if (back && (toZone != Zone.BATTLEFIELD || faceDown)) {
            throw new Refused("Only a card put onto the battlefield face up can enter as its back.");
        }
        Card backFace = toZone == Zone.BATTLEFIELD && !faceDown ? backToEnter(game, card, back) : null;
        int zccBefore = card.getZoneChangeCounter(game);
        switch (to) {
            case "libraryTop" -> actor.putCardsOnTopOfLibrary(card, game, source, false);
            case "libraryBottom" -> actor.putCardsOnBottomOfLibrary(card, game, source);
            case "battlefield" -> {
                if (faceDown) {
                    if (from != Zone.HAND && from != Zone.EXILED && from != Zone.GRAVEYARD) {
                        throw new Refused("Only a card can be put onto the battlefield face down.");
                    }
                    Set<Card> one = new HashSet<>();
                    one.add(card);
                    ManifestEffect.doManifestCards(game, source, actor, one, false, tapped);
                    name = from == Zone.HAND ? "a card" : name;
                } else if (backFace != null) {
                    // XMage's own mark for "enters transformed": without it a back half is swapped for the front.
                    String mark = TransformingDoubleFacedCard.VALUE_KEY_ENTER_TRANSFORMED + backFace.getId()
                            + backFace.getZoneChangeCounter(game);
                    game.getState().setValue(mark, Boolean.TRUE);
                    actor.moveCards(backFace, Zone.BATTLEFIELD, source, game, tapped, false, false, null);
                    game.getState().setValue(mark, Boolean.FALSE);      // read as the move starts; not left for a later one
                    name = backFace.getLogName();
                } else {
                    actor.moveCards(card, Zone.BATTLEFIELD, source, game, tapped, false, false, null);
                }
            }
            default -> actor.moveCards(card, toZone, source, game);
        }
        Zone now = game.getState().getZone(card.getId());
        if (now == from && card.getZoneChangeCounter(game) == zccBefore && !(card instanceof Permanent p && p.isToken())) {
            throw new Refused("The engine kept it where it is (a rule or effect stopped the move).");
        }
        String where = switch (to) {
            case "libraryTop" -> "the top of its owner's library";
            case "libraryBottom" -> "the bottom of its owner's library";
            case "battlefield" -> "the battlefield" + (faceDown ? " face down" : "") + (tapped ? " tapped" : "");
            case "hand" -> "its owner's hand";
            default -> zoneWords(toZone);
        };
        return actor.getLogName() + " moves " + name + " from " + zoneWords(from) + " to " + where;
    }

    /**
     * The back face to put onto the battlefield in place of the card, or null for the card as XMage puts it there (its
     * front). A two-faced card enters as its back when that is asked for ({@code back=true}), and also when nothing is
     * asked and only its back can be there: a modal card whose front is an instant or sorcery (Shatterskull Smashing
     * enters as Shatterskull, the Hammer Pass), which XMage otherwise keeps where it is.
     */
    static Card backToEnter(Game game, Card card, boolean asked) throws Refused {
        if (!(card.getMainCard() instanceof DoubleFacedCard two) || card instanceof Permanent) {
            if (asked) {
                throw new Refused("That card has no back face to enter as.");
            }
            return null;
        }
        Card front = two.getLeftHalfCard();
        Card backFace = two.getRightHalfCard();
        if (!backFace.isPermanent(game)) {
            if (asked) {
                throw new Refused("Its back face cannot be on the battlefield.");
            }
            return null;
        }
        return asked || !front.isPermanent(game) ? backFace : null;
    }

    private static String tap(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        boolean want = c.bool("tapped");
        if (p.isTapped() == want) {
            throw new Refused(want ? "It is already tapped." : "It is already untapped.");
        }
        boolean changed = want ? p.tap(source(game, actor, p.getId()), game) : p.untap(game);
        if (!changed) {
            throw new Refused("An effect stopped that.");
        }
        return actor.getLogName() + (want ? " taps " : " untaps ") + p.getLogName();
    }

    private static String untapAll(Game game, Player actor) throws Refused {
        int n = 0;
        for (Permanent p : game.getBattlefield().getAllActivePermanents(actor.getId())) {
            if (p.isTapped() && p.untap(game)) {
                n++;
            }
        }
        if (n == 0) {
            throw new Refused("Nothing of yours is tapped.");
        }
        return actor.getLogName() + " untaps " + n + (n == 1 ? " permanent" : " permanents");
    }

    static Counter counter(String name, int amount) {
        CounterType type = CounterType.findByName(name);
        return type != null ? type.createInstance(amount) : new Counter(name, amount);
    }

    static String validCounterName(String raw) throws Refused {
        String name = raw == null ? "" : raw.trim();
        if (name.isEmpty() || name.length() > 24 || !name.matches("[A-Za-z0-9+/\\- ']+")) {
            throw new Refused("Give the counter a short name.");
        }
        return name;
    }

    private static String counters(Game game, Player actor, ManualCommand c) throws Refused {
        String name = validCounterName(c.get("counter"));
        int delta = c.integer("delta", 0);
        if (delta == 0 || Math.abs(delta) > MAX_DELTA) {
            throw new Refused("Add or remove 1 to " + MAX_DELTA + " counters.");
        }
        UUID playerId = c.uuid("player");
        if (playerId != null) {
            Player target = seat(game, playerId);
            Ability source = source(game, actor, null);
            if (delta > 0) {
                target.addCounters(counter(name, delta), actor.getId(), source, game);
            } else {
                int has = target.getCountersCount(name);
                if (has == 0) {
                    throw new Refused("There is no " + name + " counter to remove.");
                }
                target.loseCounters(name, Math.min(has, -delta), source, game);
            }
            return actor.getLogName() + (delta > 0 ? " gives " : " removes ") + Math.abs(delta) + " " + name
                    + (Math.abs(delta) == 1 ? " counter" : " counters") + (delta > 0 ? " to " : " from ") + target.getLogName();
        }
        Card card = visibleCard(game, actor, c.uuid("object"));
        Zone zone = game.getState().getZone(card.getId());
        if (zone != Zone.BATTLEFIELD && zone != Zone.EXILED) {
            throw new Refused("Counters go on permanents and on exiled cards.");
        }
        Ability source = source(game, actor, card.getId());
        if (delta > 0) {
            card.addCounters(counter(name, delta), actor.getId(), source, game);
        } else {
            int has = card.getCounters(game).getCount(name);
            if (has == 0) {
                throw new Refused("There is no " + name + " counter on it.");
            }
            card.removeCounters(name, Math.min(has, -delta), source, game);
        }
        return actor.getLogName() + (delta > 0 ? " puts " : " removes ") + Math.abs(delta) + " " + name
                + (Math.abs(delta) == 1 ? " counter" : " counters") + (delta > 0 ? " on " : " from ")
                + (card.isFaceDown(game) ? "a face-down card" : card.getLogName());
    }

    private static String life(Game game, Player actor, ManualCommand c) throws Refused {
        Player target = seat(game, c.uuid("player"));
        int delta = c.integer("delta", 0);
        if (delta == 0 || Math.abs(delta) > 999) {
            throw new Refused("Change life by 1 to 999.");
        }
        Ability source = source(game, actor, null);
        int before = target.getLife();
        if (delta > 0) {
            target.gainLife(delta, game, source);
        } else {
            target.loseLife(-delta, game, source, false);
        }
        int after = target.getLife();
        if (after == before) {
            throw new Refused("An effect stopped the change of life.");
        }
        return actor.getLogName() + " changes " + target.getLogName() + "'s life from " + before + " to " + after;
    }

    private static String powerToughness(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        String mode = c.get("mode") == null ? "set" : c.get("mode");
        Ability source = source(game, actor, p.getId());
        switch (mode) {
            case "reset" -> {
                int n = discardManualPT(game, p);
                if (n == 0) {
                    throw new Refused("No power or toughness was changed by hand on it.");
                }
                return actor.getLogName() + " resets the power and toughness of " + p.getLogName();
            }
            case "set" -> {
                int power = c.integer("power", Integer.MIN_VALUE);
                int toughness = c.integer("toughness", Integer.MIN_VALUE);
                if (power < 0 || power > MAX_DELTA || toughness < 0 || toughness > MAX_DELTA) {
                    throw new Refused("Set power and toughness from 0 to " + MAX_DELTA + ".");
                }
                ContinuousEffect effect = new SetBasePowerToughnessTargetEffect(power, toughness, Duration.Custom);
                effect.setTargetPointer(new FixedTarget(p, game));
                game.addEffect(effect, new ManualPTSource(source));
                return actor.getLogName() + " sets the base power and toughness of " + p.getLogName() + " to " + power + "/" + toughness;
            }
            case "add" -> {
                int power = c.integer("power", 0);
                int toughness = c.integer("toughness", 0);
                if ((power == 0 && toughness == 0) || Math.abs(power) > MAX_DELTA || Math.abs(toughness) > MAX_DELTA) {
                    throw new Refused("Change power or toughness by 1 to " + MAX_DELTA + ".");
                }
                ContinuousEffect effect = new BoostTargetEffect(power, toughness, Duration.Custom);
                effect.setTargetPointer(new FixedTarget(p, game));
                game.addEffect(effect, new ManualPTSource(source));
                return actor.getLogName() + " gives " + p.getLogName() + " " + signed(power) + "/" + signed(toughness);
            }
            default -> throw new Refused("Unknown power and toughness change: " + mode);
        }
    }

    private static String signed(int n) {
        return n >= 0 ? "+" + n : String.valueOf(n);
    }

    /** Ends the manual power and toughness effects on this permanent; how many ended. */
    private static int discardManualPT(Game game, Permanent p) {
        int n = 0;
        for (ContinuousEffect effect : game.getContinuousEffects().getLayeredEffects(game)) {
            boolean ours = false;
            for (Ability a : game.getContinuousEffects().getLayeredEffectAbilities(effect)) {
                ours |= a instanceof ManualPTSource;
            }
            if (ours && !effect.isDiscarded()) {
                List<UUID> targets = effect.getTargetPointer().getTargets(game, null);
                if (targets.contains(p.getId())) {
                    effect.discard();
                    n++;
                }
            }
        }
        return n;
    }

    private static String control(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        Player to = seat(game, c.uuid("to"));
        if (p.getControllerId().equals(to.getId())) {
            throw new Refused(to.getName() + " controls it already.");
        }
        ContinuousEffect effect = new GainControlTargetEffect(Duration.Custom, true, to.getId());
        effect.setTargetPointer(new FixedTarget(p, game));
        game.addEffect(effect, source(game, actor, p.getId()));
        game.processAction();
        Permanent after = game.getPermanent(p.getId());
        if (after == null || !after.getControllerId().equals(to.getId())) {
            throw new Refused("An effect kept control where it is.");
        }
        return actor.getLogName() + " gives control of " + p.getLogName() + " to " + to.getLogName();
    }

    private static String token(Game game, Player actor, ManualCommand c) throws Refused {
        int amount = count(c, 1, MAX_COUNT);
        boolean tapped = c.bool("tapped");
        UUID copyOf = c.uuid("copyOf");
        if (copyOf != null) {
            Card card = visibleCard(game, actor, copyOf);
            Zone zone = game.getState().getZone(card.getId());
            if (card.isFaceDown(game)) {
                throw new Refused("A face-down card cannot be copied.");
            }
            CreateTokenCopyTargetEffect effect = new CreateTokenCopyTargetEffect(actor.getId(), null, false, amount, tapped, false);
            effect.setTargetPointer(zone == Zone.BATTLEFIELD ? new FixedTarget((Permanent) card, game) : new FixedTarget(card, game));
            if (!effect.apply(game, source(game, actor, card.getId())) || effect.getAddedPermanents().isEmpty()) {
                throw new Refused("The engine could not copy that.");
            }
            return actor.getLogName() + " creates " + (amount == 1 ? "a token copy" : amount + " token copies") + " of " + card.getLogName();
        }
        String name = c.get("name") == null ? "" : c.get("name").trim();
        if (name.isEmpty() || name.length() > 40) {
            throw new Refused("Name the token.");
        }
        Token token = c.get("power") == null && c.get("toughness") == null && c.get("types") == null ? knownToken(name) : null;
        if (token == null) {
            token = ManualToken.of(name, c.get("power"), c.get("toughness"), c.get("colors"), c.get("types"));
        }
        if (!token.putOntoBattlefield(amount, game, source(game, actor, null), actor.getId(), tapped, false)) {
            throw new Refused("The engine could not create that token.");
        }
        return actor.getLogName() + " creates " + amount + " " + token.getName() + (amount == 1 ? "" : "s");
    }

    /** XMage's own token of that name ("Treasure", "Food", "Soldier"), when one has a constructor without arguments. */
    static Token knownToken(String name) {
        String wanted = name.toLowerCase().replaceAll(" token$", "");
        for (TokenInfo info : TokenRepository.instance.getByType(TokenType.TOKEN)) {
            String n = info.getName() == null ? "" : info.getName().toLowerCase().replaceAll(" token$", "");
            if (!n.equals(wanted)) {
                continue;
            }
            try {
                Class<?> cls = Class.forName(info.getFullClassFileName(), true, ManualActions.class.getClassLoader());
                Object made = cls.getConstructor().newInstance();
                if (made instanceof Token t) {
                    return t;
                }
            } catch (ReflectiveOperationException | LinkageError e) {
                // that class needs arguments, or is not there: try the next one
            }
        }
        return null;
    }

    private static String face(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        if (!p.getControllerId().equals(actor.getId())) {
            throw new Refused("Only permanents you control can be turned over.");
        }
        boolean down = c.bool("down");
        if (p.isFaceDown(game) == down) {
            throw new Refused(down ? "It is face down already." : "It is face up already.");
        }
        Ability source = source(game, actor, p.getId());
        if (down) {
            if (!BecomesFaceDownCreatureEffect.canBeTurnedFaceDown(p)) {
                throw new Refused("A double-faced or melded permanent cannot be turned face down.");
            }
            String name = p.getLogName();
            game.addEffect(new BecomesFaceDownCreatureEffect(null, new MageObjectReference(p, game), Duration.Custom,
                    BecomesFaceDownCreatureEffect.FaceDownType.MANUAL), source);
            game.processAction();
            if (!p.isFaceDown(game)) {
                throw new Refused("The engine kept it face up.");
            }
            return actor.getLogName() + " turns " + name + " face down";
        }
        if (!p.turnFaceUp(source, game, actor.getId())) {
            throw new Refused("An effect kept it face down.");
        }
        return actor.getLogName() + " turns " + p.getLogName() + " face up";
    }

    private static String transform(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        if (p.isFaceDown(game)) {
            throw new Refused("A face-down permanent cannot transform.");
        }
        String before = p.getLogName();
        if (!p.transform(null, game, true)) {
            throw new Refused("It cannot transform.");
        }
        return actor.getLogName() + " transforms " + before;
    }

    private static String flip(Game game, Player actor, ManualCommand c) throws Refused {
        Permanent p = permanent(game, actor, c.uuid("object"));
        if (p.isFlipped() || !p.flip(game)) {
            throw new Refused("It cannot flip.");
        }
        return actor.getLogName() + " flips " + p.getLogName();
    }

    private static String draw(Game game, Player actor, ManualCommand c) throws Refused {
        int n = count(c, 1, MAX_COUNT);
        int drawn = actor.drawCards(n, source(game, actor, null), game);
        return actor.getLogName() + " draws " + drawn + (drawn == 1 ? " card" : " cards");
    }

    private static String mill(Game game, Player actor, ManualCommand c) throws Refused {
        int n = count(c, 1, MAX_COUNT);
        int milled = actor.millCards(n, source(game, actor, null), game).size();
        return actor.getLogName() + " mills " + milled + (milled == 1 ? " card" : " cards");
    }

    private static String scry(Game game, Player actor, ManualCommand c, boolean surveil) throws Refused {
        int n = count(c, 1, MAX_COUNT);
        Ability source = source(game, actor, null);
        if (surveil) {
            actor.surveil(n, source, game);
        } else {
            actor.scry(n, source, game);
        }
        return actor.getLogName() + (surveil ? " surveils " : " scries ") + n;
    }

    private static String reveal(Game game, Player actor, ManualCommand c) throws Refused {
        Card card = visibleCard(game, actor, c.uuid("object"));
        if (game.getState().getZone(card.getId()) != Zone.HAND) {
            throw new Refused("Reveal works on a card in your hand.");
        }
        actor.revealCards(source(game, actor, card.getId()), "Revealed by hand", new CardsImpl(card), game);
        return actor.getLogName() + " reveals " + card.getLogName() + " from their hand";
    }

    /** Marks the power and toughness effects made by hand, so a reset finds them. */
    static final class ManualPTSource extends SimpleStaticAbility {
        ManualPTSource(Ability like) {
            super(Zone.OUTSIDE, new InfoEffect("Manual power and toughness"));
            setControllerId(like.getControllerId());
            setSourceId(like.getSourceId());
        }

        private ManualPTSource(final ManualPTSource ability) {
            super(ability);
        }

        @Override
        public ManualPTSource copy() {
            return new ManualPTSource(this);
        }
    }
}
