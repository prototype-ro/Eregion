package io.eregion.play.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonNull;
import com.google.gson.JsonObject;
import io.eregion.play.bridge.Sequencers.Ask;
import io.eregion.play.bridge.Sequencers.Kind;
import io.eregion.play.bridge.Table.SeatMeta;
import mage.choices.Choice;
import mage.interfaces.callback.ClientCallback;
import mage.interfaces.callback.ClientCallbackMethod;
import mage.util.MultiAmountMessage;
import mage.view.AbilityPickerView;
import mage.view.CardView;
import mage.view.CardsView;
import mage.view.CombatGroupView;
import mage.view.GameClientMessage;
import mage.view.GameView;
import mage.view.ManaPoolView;
import mage.view.PermanentView;
import mage.view.PlayerView;

import java.io.Serializable;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** XMage's question callbacks to the protocol's prompts. */
public final class Prompts {

    private Prompts() {
    }

    /** One question from the engine that waits for an answer, as received. */
    public record EnginePrompt(ClientCallbackMethod method, String html, Map<String, Serializable> options,
                               boolean required, Set<UUID> targets, CardsView cards1, CardsView cards2,
                               int min, int max, Choice choice, List<MultiAmountMessage> amounts,
                               Map<UUID, String> abilities, GameView view) {

        public String text() {
            return Texts.plain(html);
        }

        /** Ids the engine offers: the targets, or the shown cards when it names no targets. */
        public Set<UUID> candidates() {
            if (targets != null && !targets.isEmpty()) {
                return targets;
            }
            return cards1 == null ? Set.of() : cards1.keySet();
        }

        public int chosenCount() {
            Object chosen = options == null ? null : options.get("chosenTargets");
            return chosen instanceof Collection<?> c ? c.size() : 0;
        }

        @SuppressWarnings("unchecked")
        public List<UUID> optionIds(String key) {
            Object v = options == null ? null : options.get(key);
            return v instanceof Collection<?> c ? new ArrayList<>((Collection<UUID>) c) : List.of();
        }

        public boolean isAttackers() {
            return method == ClientCallbackMethod.GAME_SELECT && text().startsWith("Select attackers");
        }

        public boolean isBlockers() {
            return method == ClientCallbackMethod.GAME_SELECT && text().startsWith("Select blockers");
        }

        public boolean isPriority() {
            return method == ClientCallbackMethod.GAME_SELECT && !isAttackers() && !isBlockers();
        }

        public boolean isTriggerOrder() {
            return method == ClientCallbackMethod.GAME_TARGET && text().startsWith("Pick triggered ability");
        }
    }

    /** True for the callbacks that wait for an answer. */
    public static boolean isQuestion(ClientCallbackMethod m) {
        return switch (m) {
            case GAME_ASK, GAME_SELECT, GAME_TARGET, GAME_CHOOSE_ABILITY, GAME_CHOOSE_CHOICE, GAME_CHOOSE_PILE,
                 GAME_PLAY_MANA, GAME_PLAY_XMANA, GAME_GET_AMOUNT, GAME_GET_MULTI_AMOUNT -> true;
            default -> false;
        };
    }

    public static EnginePrompt read(ClientCallback cb) {
        Object data = cb.getData();
        if (data instanceof AbilityPickerView a) {
            return new EnginePrompt(cb.getMethod(), a.getMessage(), Map.of(), true, Set.of(), null, null, 0, 0,
                    null, null, new LinkedHashMap<>(a.getChoices()), a.getGameView());
        }
        GameClientMessage g = (GameClientMessage) data;
        String html = g.getMessage();
        if (html == null && g.getChoice() != null) {
            html = g.getChoice().getMessage();
            if (g.getChoice().getSubMessage() != null) {
                html = html + " " + g.getChoice().getSubMessage();
            }
        }
        return new EnginePrompt(cb.getMethod(), html, g.getOptions() == null ? Map.of() : g.getOptions(), g.isFlag(),
                g.getTargets() == null ? Set.of() : g.getTargets(), g.getCardsView1(), g.getCardsView2(),
                g.getMin(), g.getMax(), g.getChoice(), g.getMessages(), null, g.getGameView());
    }

    // ------------------------------------------------------------------ what a sequencer sees

    public static Ask ask(EnginePrompt ep, UUID myPlayerId, GameView view) {
        Kind kind;
        Set<UUID> candidates = ep.candidates();
        String text = ep.text();
        if (ep.isAttackers()) {
            kind = Kind.ATTACKERS;
            candidates = new LinkedHashSet<>(ep.optionIds("possibleAttackers"));
        } else if (ep.isBlockers()) {
            kind = Kind.BLOCKERS;
            candidates = new LinkedHashSet<>(ep.optionIds("possibleBlockers"));
        } else if (ep.isTriggerOrder()) {
            kind = Kind.TRIGGER_ORDER;
        } else if (ep.method() == ClientCallbackMethod.GAME_TARGET) {
            if (text.contains("to attack")) {
                kind = Kind.ATTACK_TARGET;
            } else if (text.startsWith("Select attacker to block")) {
                kind = Kind.BLOCK_TARGET;
            } else {
                kind = Kind.TARGET;
            }
        } else {
            kind = Kind.OTHER;
        }
        Map<UUID, UUID> attacks = new LinkedHashMap<>();
        Map<UUID, Set<UUID>> blocks = new LinkedHashMap<>();
        if (view != null) {
            Set<UUID> mine = myPermanents(view, myPlayerId);
            for (CombatGroupView g : view.getCombat()) {
                for (UUID a : g.getAttackers().keySet()) {
                    if (mine.contains(a) && g.getDefenderId() != null) {
                        attacks.put(a, g.getDefenderId());
                    }
                }
                for (UUID b : g.getBlockers().keySet()) {
                    if (mine.contains(b)) {
                        blocks.computeIfAbsent(b, x -> new LinkedHashSet<>()).addAll(g.getAttackers().keySet());
                    }
                }
            }
        }
        return new Ask(kind, text, candidates, ep.required(), attacks, blocks, ep.chosenCount());
    }

    private static Set<UUID> myPermanents(GameView view, UUID myPlayerId) {
        for (PlayerView p : view.getPlayers()) {
            if (p.getPlayerId().equals(myPlayerId)) {
                return p.getBattlefield().keySet();
            }
        }
        return Set.of();
    }

    // ------------------------------------------------------------------ protocol prompt

    /** A prompt as sent to the table, with what is needed to turn its answer back into engine calls. */
    public static final class Open {
        public final String id;
        public final String kind;
        public final JsonObject json;
        public final EnginePrompt engine;
        /** distribute: the keys of {@code among}, in the engine's order. */
        public List<String> amongKeys = List.of();
        /** pick: how many picks the prompt offered. */
        public int maxPicks = 1;
        /** XMage has a way to back out of this question. */
        public boolean cancellable;

        Open(String id, String kind, JsonObject json, EnginePrompt engine) {
            this.id = id;
            this.kind = kind;
            this.json = json;
            this.engine = engine;
        }
    }

    public static Open open(Table t, String viewer, EnginePrompt ep, String id) {
        GameView gv = ep.view();
        SeatMeta me = t.seat(viewer);
        JsonObject p = new JsonObject();
        p.addProperty("id", id);
        p.addProperty("text", t.display(ep.html()));
        UUID source = Texts.objectId(ep.options().get("secondMessage") instanceof String s ? s : null);
        if (source == null) {
            source = Texts.objectId(ep.html());
        }
        StateMapper.addNullable(p, "source", source == null ? null : source.toString());

        String text = ep.text();
        String kind;
        Open open;
        switch (ep.method()) {
            case GAME_ASK -> {
                if (text.startsWith("Mulligan")) {
                    kind = "mulligan";
                    p.addProperty("handSize", gv == null ? 0 : gv.getMyHand().size());
                } else {
                    kind = "yesNo";
                    p.addProperty("yes", option(ep, "UI.left.btn.text", "Yes"));
                    p.addProperty("no", option(ep, "UI.right.btn.text", "No"));
                }
                open = new Open(id, kind, p, ep);
            }
            case GAME_SELECT -> {
                if (ep.isAttackers()) {
                    kind = "attackers";
                    p.add("canAttack", ids(t, ep.optionIds("possibleAttackers")));
                    p.add("defenders", defenders(t, gv, me));
                } else if (ep.isBlockers()) {
                    kind = "blockers";
                    p.add("canBlock", ids(t, ep.optionIds("possibleBlockers")));
                    p.add("attackers", attackersOf(gv, me));
                } else {
                    kind = "priority";
                    p.addProperty("canPass", true);
                    JsonArray until = new JsonArray();
                    until.add("nextStep");
                    until.add("stackEmpty");
                    until.add("endOfTurn");
                    until.add("myTurn");
                    p.add("passUntil", until);
                }
                open = new Open(id, kind, p, ep);
            }
            case GAME_TARGET -> {
                Set<UUID> visible = gv == null ? Set.of() : StateMapper.visibleIds(gv);
                JsonArray shown = new JsonArray();
                if (ep.cards1() != null && gv != null) {
                    for (CardView c : ep.cards1().values()) {
                        if (!visible.contains(c.getId())) {
                            shown.add(StateMapper.shownCard(t, viewer, gv, c));
                        }
                    }
                }
                if (ep.isTriggerOrder()) {
                    kind = "order";
                    p.add("objects", ids(t, ep.candidates()));
                    p.add("shown", shown);
                    open = new Open(id, kind, p, ep);
                } else {
                    kind = "pick";
                    JsonArray objects = new JsonArray();
                    JsonArray seats = new JsonArray();
                    for (UUID c : ep.candidates()) {
                        String seat = t.seatOfPlayer(c);
                        if (seat != null) {
                            seats.add(seat);
                        } else {
                            objects.add(c.toString());
                        }
                    }
                    int[] counter = Texts.selectedOf(text);
                    int max = 1;
                    int min = ep.required() ? 1 : 0;
                    if (counter != null && counter[1] > counter[0]) {
                        max = counter[1] - counter[0];
                        if (counter[2] >= 0) {
                            min = Math.max(0, counter[2] - counter[0]);
                        }
                    }
                    max = Math.max(1, Math.min(max, Math.max(1, objects.size() + seats.size())));
                    min = Math.min(min, max);
                    p.addProperty("min", min);
                    p.addProperty("max", max);
                    p.add("objects", objects);
                    p.add("seats", seats);
                    p.addProperty("optional", !ep.required());
                    p.add("shown", shown);
                    open = new Open(id, kind, p, ep);
                    open.maxPicks = max;
                }
            }
            case GAME_CHOOSE_ABILITY -> {
                kind = "choice";
                JsonArray options = new JsonArray();
                for (Map.Entry<UUID, String> e : ep.abilities().entrySet()) {
                    options.add(optionJson(e.getKey().toString(), t.display(e.getValue())));
                }
                p.add("options", options);
                p.addProperty("min", 1);
                p.addProperty("max", 1);
                open = new Open(id, kind, p, ep);
            }
            case GAME_CHOOSE_CHOICE -> {
                kind = "choice";
                JsonArray options = new JsonArray();
                Choice c = ep.choice();
                if (c.isKeyChoice()) {
                    for (Map.Entry<String, String> e : c.getKeyChoices().entrySet()) {
                        options.add(optionJson(e.getKey(), t.display(e.getValue())));
                    }
                } else {
                    for (String s : c.getChoices()) {
                        options.add(optionJson(s, t.display(s)));
                    }
                }
                p.add("options", options);
                p.addProperty("min", c.isRequired() ? 1 : 0);
                p.addProperty("max", 1);
                open = new Open(id, kind, p, ep);
            }
            case GAME_CHOOSE_PILE -> {
                kind = "piles";
                Set<UUID> visible = gv == null ? Set.of() : StateMapper.visibleIds(gv);
                JsonArray piles = new JsonArray();
                JsonArray shown = new JsonArray();
                for (CardsView pile : new CardsView[]{ep.cards1(), ep.cards2()}) {
                    JsonArray one = new JsonArray();
                    if (pile != null) {
                        for (CardView c : pile.values()) {
                            one.add(c.getId().toString());
                            if (!visible.contains(c.getId()) && gv != null) {
                                shown.add(StateMapper.shownCard(t, viewer, gv, c));
                            }
                        }
                    }
                    piles.add(one);
                }
                p.add("piles", piles);
                p.add("shown", shown);
                open = new Open(id, kind, p, ep);
            }
            case GAME_PLAY_MANA, GAME_PLAY_XMANA -> {
                kind = "mana";
                p.addProperty("cost", Texts.manaCost(text));
                JsonArray payable = new JsonArray();
                JsonArray pool = new JsonArray();
                if (gv != null) {
                    PlayerView mine = gv.getMyPlayer();
                    if (gv.getCanPlayObjects() != null) {
                        if (mine != null) {
                            for (PermanentView perm : mine.getBattlefield().values()) {
                                if (canMakeMana(gv, perm.getId())) {
                                    payable.add(perm.getId().toString());
                                }
                            }
                        }
                        for (CardView c : gv.getMyHand().values()) {
                            if (canMakeMana(gv, c.getId())) {
                                payable.add(c.getId().toString());
                            }
                        }
                    }
                    if (mine != null) {
                        ManaPoolView m = mine.getManaPool();
                        addIf(pool, "W", m.getWhite());
                        addIf(pool, "U", m.getBlue());
                        addIf(pool, "B", m.getBlack());
                        addIf(pool, "R", m.getRed());
                        addIf(pool, "G", m.getGreen());
                        addIf(pool, "C", m.getColorless());
                    }
                }
                p.add("payable", payable);
                p.add("pool", pool);
                open = new Open(id, kind, p, ep);
            }
            case GAME_GET_AMOUNT -> {
                kind = "number";
                p.addProperty("min", ep.min());
                p.addProperty("max", ep.max());
                open = new Open(id, kind, p, ep);
            }
            case GAME_GET_MULTI_AMOUNT -> {
                kind = "distribute";
                List<String> keys = new ArrayList<>();
                Map<String, Integer> seen = new HashMap<>();
                StringBuilder labels = new StringBuilder();
                List<MultiAmountMessage> amounts = ep.amounts() == null ? List.of() : ep.amounts();
                for (int i = 0; i < amounts.size(); i++) {
                    MultiAmountMessage m = amounts.get(i);
                    UUID object = Texts.objectId(m.message);
                    String key = object == null ? "#" + i : t.protocolId(object);
                    if (seen.merge(key, 1, Integer::sum) > 1) {
                        key = "#" + i;
                    }
                    keys.add(key);
                    if (labels.length() > 0) {
                        labels.append("; ");
                    }
                    labels.append(t.display(m.message)).append(" (").append(m.min).append(" to ").append(m.max).append(')');
                }
                Object title = ep.options().get("title");
                Object header = ep.options().get("header");
                String headline = (title == null ? "" : t.display(title.toString()) + " ")
                        + (header == null ? "" : t.display(header.toString()) + " ");
                p.addProperty("text", (headline + labels).trim());
                p.addProperty("total", ep.max());
                JsonArray among = new JsonArray();
                keys.forEach(among::add);
                p.add("among", among);
                p.addProperty("min", ep.min());
                open = new Open(id, kind, p, ep);
                open.amongKeys = keys;
            }
            default -> throw new IllegalArgumentException("not a question: " + ep.method());
        }
        p.addProperty("kind", open.kind);
        open.cancellable = switch (open.kind) {
            case "mana" -> true;                                             // answering "no" drops the spell or ability
            case "pick" -> !ep.required() || ep.chosenCount() > 0;           // "done" or "no target"
            case "choice" -> ep.method() == ClientCallbackMethod.GAME_CHOOSE_ABILITY
                    ? ep.abilities().values().stream().anyMatch(v -> Texts.plain(v).equalsIgnoreCase("Cancel"))
                    : !ep.choice().isRequired();
            default -> false;
        };
        p.addProperty("cancellable", open.cancellable);
        return open;
    }

    private static String option(EnginePrompt ep, String key, String fallback) {
        Object v = ep.options().get(key);
        return v == null ? fallback : v.toString();
    }

    private static JsonObject optionJson(String key, String label) {
        JsonObject o = new JsonObject();
        o.addProperty("key", key);
        o.addProperty("label", label);
        return o;
    }

    private static JsonArray ids(Table t, Collection<UUID> ids) {
        JsonArray a = new JsonArray();
        for (UUID id : ids) {
            a.add(t.protocolId(id));
        }
        return a;
    }

    private static void addIf(JsonArray pool, String letter, int amount) {
        if (amount > 0) {
            pool.add(letter);
        }
    }

    /**
     * Who can be attacked: XMage names the defenders only per attacker, after it is chosen, so
     * this lists every other player still in the game and their planeswalkers and battles.
     */
    private static JsonArray defenders(Table t, GameView gv, SeatMeta me) {
        JsonArray a = new JsonArray();
        if (gv == null) {
            return a;
        }
        for (PlayerView p : gv.getPlayers()) {
            if (me != null && p.getPlayerId().equals(me.playerId) || p.hasLeft()) {
                continue;
            }
            String seat = t.seatOfPlayer(p.getPlayerId());
            if (seat != null) {
                a.add(seat);
            }
            for (PermanentView perm : p.getBattlefield().values()) {
                if (perm.isPlaneswalker() || perm.isBattle()) {
                    a.add(perm.getId().toString());
                }
            }
        }
        return a;
    }

    /** Creatures attacking this seat or its permanents. */
    private static JsonArray attackersOf(GameView gv, SeatMeta me) {
        JsonArray a = new JsonArray();
        if (gv == null || me == null) {
            return a;
        }
        Set<UUID> mine = myPermanents(gv, me.playerId);
        for (CombatGroupView g : gv.getCombat()) {
            if (g.getDefenderId() != null && (g.getDefenderId().equals(me.playerId) || mine.contains(g.getDefenderId()))) {
                for (UUID attacker : g.getAttackers().keySet()) {
                    a.add(attacker.toString());
                }
            }
        }
        return a;
    }

    /**
     * XMage marks what can be played, not what can pay: an object counts as a mana source when one
     * of its playable abilities reads like a mana ability.
     */
    static boolean canMakeMana(GameView gv, UUID id) {
        mage.players.PlayableObjectStats stats = gv.getCanPlayObjects().getStats(id);
        return stats != null && stats.getPlayableAbilityNames().stream().anyMatch(Texts::isManaAbility);
    }

    public static JsonObject nullPrompt() {
        JsonObject m = new JsonObject();
        m.addProperty("t", "prompt");
        m.add("prompt", JsonNull.INSTANCE);
        return m;
    }
}
