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

        /**
         * Ids the engine will take. For a pick among shown cards (a library search) XMage sends
         * every card of the zone and names the ones that may be chosen in the option
         * "possibleTargets"; when that option is missing none of them may. Only for ordering
         * triggers are the shown entries themselves the candidates.
         */
        @SuppressWarnings("unchecked")
        public Set<UUID> candidates() {
            Object possible = options == null ? null : options.get("possibleTargets");
            if (possible instanceof Collection<?> c) {
                return new LinkedHashSet<>((Collection<UUID>) c);
            }
            if (targets != null && !targets.isEmpty()) {
                return targets;
            }
            if (isTriggerOrder() && cards1 != null) {
                return cards1.keySet();
            }
            return Set.of();
        }

        /** How many picks the engine has taken so far for this question: its list of them, or the counter in its text. */
        public int chosenCount() {
            Object chosen = options == null ? null : options.get("chosenTargets");
            int listed = chosen instanceof Collection<?> c ? c.size() : 0;
            int[] counter = Texts.selectedOf(text());
            return Math.max(listed, counter == null ? 0 : counter[0]);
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
        /** pick: the ids on offer; mana: the sources on offer. An answer naming anything else is refused here. */
        public final Set<String> offered = new LinkedHashSet<>();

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
        StateMapper.addNullable(p, "source", sourceInState(t, gv, source));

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
                    p.add("canAttack", ids(t, withDeclared(ep.optionIds("possibleAttackers"), gv, me, true)));
                    p.add("defenders", defenders(t, gv, me));
                } else if (ep.isBlockers()) {
                    kind = "blockers";
                    p.add("canBlock", ids(t, withDeclared(ep.optionIds("possibleBlockers"), gv, me, false)));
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
                    Set<UUID> choosable = ep.candidates();
                    for (CardView c : ep.cards1().values()) {
                        // Of a searched zone only the cards that may be chosen are sent; all of it when none may.
                        if (!visible.contains(c.getId()) && (choosable.isEmpty() || choosable.contains(c.getId()))) {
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
                    int offered = objects.size() + seats.size();
                    int[] limits = pickLimits(Texts.selectedOf(text), ep.required(), offered);
                    int min = limits[0];
                    int max = limits[1];
                    p.addProperty("min", min);
                    p.addProperty("max", max);
                    p.add("objects", objects);
                    p.add("seats", seats);
                    // "optional" says the same as min 0: no pick is a valid answer. Whether the whole
                    // action can be backed out of is "cancellable".
                    p.addProperty("optional", min == 0);
                    p.add("shown", shown);
                    open = new Open(id, kind, p, ep);
                    open.maxPicks = max;
                    for (UUID c : ep.candidates()) {
                        open.offered.add(t.protocolId(c));
                    }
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
                String cost = Texts.manaCost(text);
                p.addProperty("cost", cost);
                JsonArray payable = new JsonArray();
                JsonArray pool = new JsonArray();
                if (gv != null) {
                    PlayerView mine = gv.getMyPlayer();
                    if (gv.getCanPlayObjects() != null) {
                        if (mine != null) {
                            for (PermanentView perm : mine.getBattlefield().values()) {
                                if (canPayFor(gv, perm.getId(), cost)) {
                                    payable.add(perm.getId().toString());
                                }
                            }
                        }
                        for (CardView c : gv.getMyHand().values()) {
                            if (canPayFor(gv, c.getId(), cost)) {
                                payable.add(c.getId().toString());
                            }
                        }
                    }
                    if (mine != null) {
                        ManaPoolView m = mine.getManaPool();
                        // Only the colours that can go towards what is left of the cost.
                        addIf(pool, "W", m.getWhite(), cost);
                        addIf(pool, "U", m.getBlue(), cost);
                        addIf(pool, "B", m.getBlack(), cost);
                        addIf(pool, "R", m.getRed(), cost);
                        addIf(pool, "G", m.getGreen(), cost);
                        addIf(pool, "C", m.getColorless(), cost);
                    }
                }
                p.add("payable", payable);
                p.add("pool", pool);
                open = new Open(id, kind, p, ep);
                for (com.google.gson.JsonElement e : payable) {
                    open.offered.add(e.getAsString());
                }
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
                    if (object == null) {
                        // A player is named by name only ("ana_x1, life: 39").
                        String plain = Texts.plain(m.message);
                        for (Table.SeatMeta seat : t.seats()) {
                            if (plain.startsWith(seat.xmageName + ",") || plain.equals(seat.xmageName)) {
                                key = seat.id;
                            }
                        }
                    }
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

    /**
     * XMage lists the creatures that can still be declared. An answer is the whole declaration,
     * so the viewer's creatures that are already attacking (or blocking) belong on offer too.
     */
    private static List<UUID> withDeclared(List<UUID> possible, GameView gv, SeatMeta me, boolean attackers) {
        List<UUID> out = new ArrayList<>(possible);
        if (gv == null || me == null || me.playerId == null) {
            return out;
        }
        Set<UUID> mine = myPermanents(gv, me.playerId);
        for (CombatGroupView g : gv.getCombat()) {
            for (UUID id : (attackers ? g.getAttackers() : g.getBlockers()).keySet()) {
                if (mine.contains(id) && !out.contains(id)) {
                    out.add(id);
                }
            }
        }
        return out;
    }

    private static JsonArray ids(Table t, Collection<UUID> ids) {
        JsonArray a = new JsonArray();
        for (UUID id : ids) {
            a.add(t.protocolId(id));
        }
        return a;
    }

    private static void addIf(JsonArray pool, String letter, int amount, String cost) {
        if (amount > 0 && Texts.poolCanPay(cost, letter)) {
            pool.add(letter);
        }
    }

    /**
     * {min, max} of a pick from XMage's counter ("selected x of y, min z"; no "of y" means any
     * number), what is still to choose. Without a counter the engine asks for one at a time.
     */
    static int[] pickLimits(int[] counter, boolean required, int offered) {
        int max = 1;
        int min = required ? 1 : 0;
        if (counter != null) {
            int selected = counter[0];
            if (counter[1] < 0) {
                max = offered;                                  // any number
            } else if (counter[1] > selected) {
                max = counter[1] - selected;
            }
            if (counter[2] >= 0) {
                min = Math.max(0, counter[2] - selected);
            }
        }
        max = Math.max(1, Math.min(max, Math.max(1, offered)));
        min = Math.min(min, max);
        return new int[]{min, max};
    }

    /**
     * The prompt's source as an id the viewer has in the state: the object itself when visible,
     * the spell or ability on the stack when the id is the card behind it, else null.
     */
    static String sourceInState(Table t, GameView gv, UUID source) {
        if (source == null || gv == null) {
            return null;
        }
        if (StateMapper.visibleIds(gv).contains(source)) {
            return source.toString();
        }
        for (CardView c : gv.getStack().values()) {
            if (source.equals(t.knowledge.cardOfSpell(c.getId()))) {
                return c.getId().toString();
            }
            if (c instanceof mage.view.StackAbilityView sa && sa.getSourceCard() != null
                    && source.equals(sa.getSourceCard().getId())) {
                return c.getId().toString();
            }
        }
        return null;
    }

    /**
     * What tells one engine question from another: asked again unchanged after an answer, the
     * engine did not take the answer (or nothing came of it).
     */
    public static String signature(EnginePrompt ep) {
        StringBuilder sb = new StringBuilder();
        sb.append(ep.method()).append('|').append(ep.text()).append('|').append(ep.chosenCount()).append('|');
        sb.append(sorted(ep.candidates())).append('|');
        if (ep.method() == ClientCallbackMethod.GAME_SELECT) {
            sb.append(sorted(ep.optionIds("possibleAttackers"))).append(sorted(ep.optionIds("possibleBlockers"))).append('|');
            sb.append(viewDigest(ep.view()));
        }
        if (ep.abilities() != null) {
            sb.append(sorted(ep.abilities().keySet()));
        }
        if (ep.choice() != null) {
            sb.append(ep.choice().isKeyChoice() ? ep.choice().getKeyChoices().keySet() : ep.choice().getChoices());
        }
        if (ep.method() == ClientCallbackMethod.GAME_PLAY_MANA || ep.method() == ClientCallbackMethod.GAME_PLAY_XMANA) {
            GameView gv = ep.view();
            if (gv != null && gv.getMyPlayer() != null) {
                ManaPoolView m = gv.getMyPlayer().getManaPool();
                sb.append(m.getWhite()).append(m.getBlue()).append(m.getBlack()).append(m.getRed()).append(m.getGreen()).append(m.getColorless());
            }
        }
        return sb.toString();
    }

    private static List<String> sorted(Collection<UUID> ids) {
        List<String> out = new ArrayList<>();
        ids.forEach(i -> out.add(i.toString()));
        java.util.Collections.sort(out);
        return out;
    }

    /** A cheap picture of the table from one view: equal after an action means nothing visible happened. */
    private static String viewDigest(GameView gv) {
        if (gv == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        sb.append(gv.getTurn()).append(gv.getStep()).append(sorted(gv.getStack().keySet())).append(sorted(gv.getMyHand().keySet()));
        for (PlayerView p : gv.getPlayers()) {
            ManaPoolView m = p.getManaPool();
            int tapped = 0;
            for (PermanentView perm : p.getBattlefield().values()) {
                if (perm.isTapped()) {
                    tapped++;
                }
            }
            sb.append('/').append(p.getLife()).append(',').append(p.getBattlefield().size()).append(',').append(tapped)
                    .append(',').append(p.getGraveyard().size()).append(',').append(p.getHandCount()).append(',').append(p.getLibraryCount())
                    .append(',').append(m.getWhite()).append(m.getBlue()).append(m.getBlack()).append(m.getRed()).append(m.getGreen()).append(m.getColorless());
        }
        return sb.toString();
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

    /** A mana source with at least one ability whose mana can go to this cost. */
    static boolean canPayFor(GameView gv, UUID id, String cost) {
        mage.players.PlayableObjectStats stats = gv.getCanPlayObjects().getStats(id);
        return stats != null && stats.getPlayableAbilityNames().stream()
                .anyMatch(n -> Texts.isManaAbility(n) && Texts.manaAbilityCanPay(n, cost));
    }

    /**
     * How many ways a source can make mana, for paying automatically with the least flexible
     * source first: one per mana ability, more for each colour it names, most for "any".
     */
    static int manaFlexibility(GameView gv, UUID id) {
        mage.players.PlayableObjectStats stats = gv.getCanPlayObjects() == null ? null : gv.getCanPlayObjects().getStats(id);
        if (stats == null) {
            return 1000;
        }
        Set<Character> colours = new java.util.HashSet<>();
        int score = 0;
        for (String name : stats.getPlayableAbilityNames()) {
            if (!Texts.isManaAbility(name)) {
                continue;
            }
            score += 1;
            String text = Texts.plain(name);
            int colon = text.indexOf(':');
            if (colon > 0 && text.substring(0, colon).matches(".*\\{[0-9WUBRGCX]+}.*")) {
                score += 50;        // it costs mana to use (a Signet): after everything that is free
            }
            int add = text.toLowerCase(java.util.Locale.ROOT).indexOf("add");
            String made = add < 0 ? text : text.substring(add);
            if (made.toLowerCase(java.util.Locale.ROOT).contains("any")) {
                score += 10;
            }
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\{([WUBRGC])}").matcher(made);
            while (m.find()) {
                colours.add(m.group(1).charAt(0));
            }
        }
        return score + colours.size();
    }

    public static JsonObject nullPrompt() {
        JsonObject m = new JsonObject();
        m.addProperty("t", "prompt");
        m.add("prompt", JsonNull.INSTANCE);
        return m;
    }
}
