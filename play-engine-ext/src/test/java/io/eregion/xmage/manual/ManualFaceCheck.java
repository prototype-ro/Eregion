package io.eregion.xmage.manual;

import mage.cards.Card;
import mage.cards.CardImpl;
import mage.cards.CardSetInfo;
import mage.cards.decks.Deck;
import mage.constants.MultiplayerAttackOption;
import mage.constants.RangeOfInfluence;
import mage.constants.Rarity;
import mage.constants.Zone;
import mage.game.Game;
import mage.game.TwoPlayerDuel;
import mage.game.mulligan.MulliganType;
import mage.game.permanent.Permanent;
import mage.players.Player;
import mage.players.StubPlayer;
import mage.view.CardView;
import mage.view.PermanentView;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Changing a card's face by hand, against the real XMage 1.4.63 rules classes and real cards, in a game built in this
 * JVM (no server): a transforming card, a flip card, a modal card with two permanent faces and modal cards whose front
 * is a spell. For each, in hand and on the battlefield: what the engine's view says (the bridge offers "transform" and
 * "flip" from {@code PermanentView.canTransform()} / {@code isFlipCard()}) and what the manual action does.
 * Plain java, no test framework: run by {@code ./build.sh test}.
 */
public final class ManualFaceCheck {

    private static int checks;
    private static final List<String> failed = new ArrayList<>();

    public static void main(String[] args) {
        transforming();
        flipCard();
        modalTwoPermanents();
        modalSpellFront("mage.cards.s.ShatterskullSmashing", "Shatterskull Smashing", "Shatterskull, the Hammer Pass", Zone.HAND);
        modalSpellFront("mage.cards.m.MalakirRebirth", "Malakir Rebirth", "Malakir Mire", Zone.EXILED);
        backOnRequest();
        plainCard();
        if (!failed.isEmpty()) {
            failed.forEach(f -> System.out.println("FAILED: " + f));
            throw new AssertionError("ManualFaceCheck: " + failed.size() + " of " + checks + " checks failed");
        }
        System.out.println("ManualFaceCheck: " + checks + " checks passed");
    }

    // ------------------------------------------------------------------ the cards

    /** Delver of Secrets: no face action in hand; on the battlefield it transforms, and back. */
    private static void transforming() {
        Table t = new Table("mage.cards.d.DelverOfSecrets", "Delver of Secrets", Zone.HAND);
        check(t.run("transform", t.cardId).startsWith("REFUSED"), "transforming, hand: transform is refused");
        check(t.run("move", t.cardId, "to=battlefield").startsWith("OK"), "transforming, hand: put onto the battlefield");
        Permanent p = t.only();
        check(p != null && p.getName().equals("Delver of Secrets"), "transforming: enters as its front");
        check(p != null && t.view(p).canTransform(), "transforming, battlefield: the view says it can transform");
        check(p != null && t.run("transform", p.getId()).startsWith("OK") && t.only().getName().equals("Insectile Aberration"),
                "transforming, battlefield: transform shows the back");
        check(p != null && t.view(t.only()).canTransform(), "transforming, back up: the view still says it can transform");
        check(p != null && t.run("transform", p.getId()).startsWith("OK") && t.only().getName().equals("Delver of Secrets"),
                "transforming, battlefield: transform again shows the front");
        check(p != null && t.run("face", p.getId(), "down=true").startsWith("REFUSED"), "transforming: never turned face down");
    }

    /** Nezumi Graverobber: flips once on the battlefield, does not transform. */
    private static void flipCard() {
        Table t = new Table("mage.cards.n.NezumiGraverobber", "Nezumi Graverobber", Zone.HAND);
        check(t.run("flip", t.cardId).startsWith("REFUSED"), "flip card, hand: flip is refused");
        check(t.run("move", t.cardId, "to=battlefield").startsWith("OK"), "flip card, hand: put onto the battlefield");
        Permanent p = t.only();
        PermanentView v = p == null ? null : t.view(p);
        check(v != null && v.isFlipCard() && !v.isFlipped() && !v.canTransform(), "flip card, battlefield: the view says flip card, not flipped, no transform");
        check(p != null && t.run("transform", p.getId()).startsWith("REFUSED"), "flip card: transform is refused");
        check(p != null && t.run("flip", p.getId()).startsWith("OK") && t.view(t.only()).isFlipped(), "flip card, battlefield: flip flips it");
        check(p != null && t.run("flip", p.getId()).startsWith("REFUSED"), "flip card: a flipped card does not flip again");
    }

    /** Brightclimb Pathway: enters as its front; the engine turns it to its other face and back with "transform". */
    private static void modalTwoPermanents() {
        Table t = new Table("mage.cards.b.BrightclimbPathway", "Brightclimb Pathway", Zone.HAND);
        check(new CardView(t.game.getCard(t.cardId), t.game).getSecondCardFace() != null, "modal, hand: the view carries the other face");
        check(t.run("transform", t.cardId).startsWith("REFUSED"), "modal, hand: transform is refused");
        check(t.run("move", t.cardId, "to=battlefield").startsWith("OK"), "modal, hand: put onto the battlefield");
        Permanent p = t.only();
        check(p != null && p.getName().equals("Brightclimb Pathway"), "modal with two permanent faces: enters as its front");
        check(p != null && t.view(p).canTransform(), "modal, battlefield: the view says it can transform (so the bridge offers it)");
        check(p != null && t.run("transform", p.getId()).startsWith("OK") && t.only().getName().equals("Grimclimb Pathway"),
                "modal, battlefield: transform shows the other face");
        check(p != null && t.run("transform", p.getId()).startsWith("OK") && t.only().getName().equals("Brightclimb Pathway"),
                "modal, battlefield: transform again shows the front");
        check(p != null && t.run("move", p.getId(), "to=hand").startsWith("OK") && t.actor().getHand().contains(t.cardId),
                "modal: back to hand as the whole card");
    }

    /** A modal card whose front is an instant or sorcery: only its back can be on the battlefield, so that is what enters. */
    private static void modalSpellFront(String cls, String name, String back, Zone from) {
        Table t = new Table(cls, name, from);
        String moved = t.run("move", t.cardId, "to=battlefield");
        check(moved.startsWith("OK"), name + ", " + from + ": put onto the battlefield (" + moved + ")");
        Permanent p = t.only();
        check(p != null && p.getName().equals(back), name + ": enters as " + back + " (" + (p == null ? "nothing" : p.getName()) + ")");
        check(moved.contains(back), name + ": the log names the face that entered (" + moved + ")");
        check(p != null && p.isLand(t.game), name + ": it is a land there");
        check(p != null && !t.view(p).canTransform() && t.run("transform", p.getId()).startsWith("REFUSED"),
                name + ": no transform to a face that cannot be on the battlefield");
        check(p != null && t.run("move", p.getId(), "to=hand").startsWith("OK") && t.actor().getHand().contains(t.cardId),
                name + ": back to hand as the whole card");
        check(t.game.getBattlefield().getAllActivePermanents().isEmpty(), name + ": nothing stays on the battlefield");
    }

    /** {@code back=true} on a move to the battlefield: the back face enters, without the front ever being there. */
    private static void backOnRequest() {
        Table t = new Table("mage.cards.b.BrightclimbPathway", "Brightclimb Pathway", Zone.HAND);
        String moved = t.run("move", t.cardId, "to=battlefield", "back=true");
        Permanent p = t.only();
        check(moved.startsWith("OK") && p != null && p.getName().equals("Grimclimb Pathway"), "modal, back asked for: enters as its back (" + moved + ")");
        check(p != null && t.run("transform", p.getId()).startsWith("OK") && t.only().getName().equals("Brightclimb Pathway"),
                "modal, entered as its back: transform shows the front");

        Table d = new Table("mage.cards.d.DelverOfSecrets", "Delver of Secrets", Zone.HAND);
        moved = d.run("move", d.cardId, "to=battlefield", "back=true");
        p = d.only();
        check(moved.startsWith("OK") && p != null && p.getName().equals("Insectile Aberration"), "transforming, back asked for: enters transformed (" + moved + ")");

        Table plain = new Table("mage.cards.g.GrizzlyBears", "Grizzly Bears", Zone.HAND);
        check(plain.run("move", plain.cardId, "to=battlefield", "back=true").startsWith("REFUSED") && plain.only() == null,
                "a card with one face has no back to enter as");
        Table awake = new Table("mage.cards.v.ValakutAwakening", "Valakut Awakening", Zone.HAND);
        check(awake.run("move", awake.cardId, "to=hand", "back=true").startsWith("REFUSED"), "back is for the battlefield only");
    }

    /** Grizzly Bears: the view offers no face change. */
    private static void plainCard() {
        Table t = new Table("mage.cards.g.GrizzlyBears", "Grizzly Bears", Zone.HAND);
        check(t.run("move", t.cardId, "to=battlefield").startsWith("OK"), "plain card: put onto the battlefield");
        Permanent p = t.only();
        PermanentView v = p == null ? null : t.view(p);
        check(v != null && !v.canTransform() && !v.isFlipCard(), "plain card: the view says no transform, no flip");
        check(p != null && t.run("transform", p.getId()).startsWith("REFUSED"), "plain card: transform is refused");
    }

    // ------------------------------------------------------------------ a game with one card

    private static final class Table {
        final Game game;
        final UUID actorId;
        final UUID cardId;

        Table(String cardClass, String cardName, Zone start) {
            game = new TwoPlayerDuel(MultiplayerAttackOption.LEFT, RangeOfInfluence.ALL, MulliganType.GAME_DEFAULT.getMulligan(0), 60, 20, 7);
            Player a = new StubPlayer("Ana", RangeOfInfluence.ALL);
            Player b = new StubPlayer("Bia", RangeOfInfluence.ALL);
            Deck deck = new Deck();
            Card card = CardImpl.createCard(cardClass, new CardSetInfo(cardName, "TST", "1", Rarity.COMMON));
            if (card == null) {
                throw new AssertionError("XMage has no card class " + cardClass);
            }
            deck.getCards().add(card);
            game.loadCards(deck.getCards(), a.getId());
            game.addPlayer(a, deck);
            game.addPlayer(b, new Deck());
            game.getState().setActivePlayerId(a.getId());
            game.getState().setPriorityPlayerId(a.getId());
            actorId = a.getId();
            cardId = card.getId();
            actor().moveCards(card, start, ManualActions.source(game, actor(), cardId), game);
            if (game.getState().getZone(cardId) != start) {
                throw new AssertionError(cardName + " did not reach " + start);
            }
        }

        Player actor() {
            return game.getPlayer(actorId);
        }

        /** The one permanent on the battlefield, or null. */
        Permanent only() {
            List<Permanent> all = game.getBattlefield().getAllActivePermanents();
            return all.size() == 1 ? all.get(0) : null;
        }

        PermanentView view(Permanent p) {
            return new PermanentView(p, game.getCard(p.getId()), actorId, game);
        }

        /** "OK: <log line>", "REFUSED: <why>" or "THREW: <what>". */
        String run(String kind, UUID object, String... more) {
            StringBuilder wire = new StringBuilder(ManualCommand.PREFIX).append("id=x;kind=").append(kind).append(";object=").append(object);
            for (String m : more) {
                wire.append(';').append(m);
            }
            try {
                return "OK: " + ManualActions.execute(game, actor(), ManualCommand.parse(wire.toString())).replaceAll("<[^>]+>", "");
            } catch (ManualActions.Refused r) {
                return "REFUSED: " + r.getMessage();
            } catch (RuntimeException e) {
                return "THREW: " + e;
            }
        }
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            failed.add(what);
        }
    }
}
