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
import java.util.HashSet;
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

    /** The highest number a number prompt offers when the engine sets no real bound. */
    static final int NUMBER_MAX = 99;

    /**
     * True when the player can respond to what is on the stack: XMage lists something they can cast or activate that
     * is not a free mana ability. A mana ability that only taps or untaps and spends mana changes nothing anyone can
     * see before it is needed (CR 605.3a: it does not use the stack); one that sacrifices, discards, exiles, pays life
     * or removes counters (Ashnod's Altar, Treasure, Food Chain) is a real play in response and keeps the question.
     */
    public static boolean canRespond(GameView gv) {
        if (gv == null || gv.getCanPlayObjects() == null) {
            return false;
        }
        for (mage.players.PlayableObjectStats stats : gv.getCanPlayObjects().getObjects().values()) {
            if (stats == null) {
                continue;
            }
            for (String name : stats.getPlayableAbilityNames()) {
                if (!isManaAbility(name)) {
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * XMage's text of a mana ability whose cost is only {T}, {Q} and mana symbols: "{T}: Add {G}.", "{1}, {T}: Add
     * {C}{C}." Not "{T}, Sacrifice this artifact: Add one mana of any color." nor "Sacrifice a creature: Add {C}{C}."
     * The same rule as the table's own (frontend/src/lib/play/priority.ts freeManaCost). XMage cuts the names it lists
     * at 50 characters, after the cost in every case that matters; a name cut before its colon is not a free mana
     * ability here, so the player is asked.
     */
    public static boolean isManaAbility(String name) {
        String plain = name == null ? "" : Texts.plain(name);
        int colon = plain.indexOf(':');
        if (colon < 0 || !MANA_EFFECT.matcher(plain).find()) {
            return false;
        }
        return FREE_COST.matcher(plain.substring(0, colon)).matches();
    }

    private static final java.util.regex.Pattern MANA_EFFECT =
            java.util.regex.Pattern.compile(":\\s*add\\b", java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern FREE_COST = java.util.regex.Pattern.compile("(\\s|,|\\{[^}]*\\})*");

    /** XMage's "Done" and "Cancel" entries in a mode picker. */
    public static boolean isModeControl(UUID key) {
        return mage.abilities.Modes.CHOOSE_OPTION_DONE_ID.equals(key) || mage.abilities.Modes.CHOOSE_OPTION_CANCEL_ID.equals(key);
    }

    /**
     * {selected, max, min} for XMage's mode picker of a spell or ability that has the player choose more than one mode
     * ("Choose mode (selected 0 of 3, min 1)"); null for anything else, a "choose one" included (that stays a
     * single choice) and modes paid with paws ({P}), which keep XMage's own one-at-a-time questions.
     */
    public static int[] modeCounter(EnginePrompt ep) {
        if (ep.method() != ClientCallbackMethod.GAME_CHOOSE_ABILITY || ep.abilities() == null) {
            return null;
        }
        String text = ep.text();
        if (!text.startsWith("Choose mode") || text.contains("{P}")) {
            return null;
        }
        int[] c = Texts.selectedOf(text);
        if (c == null || c[1] < 2 || c[0] != 0) {
            return null;
        }
        return c;
    }

    /**
     * Whether the spell or ability whose modes are asked lets the same mode be chosen more than once (CR 700.2d,
     * "You may choose the same mode more than once."): read from its rules on the stack, where it is while its modes
     * are chosen. XMage keeps such a mode on offer after it was chosen (HumanPlayer.chooseMode).
     */
    public static boolean modesRepeat(EnginePrompt ep) {
        GameView gv = ep.view();
        if (gv == null || gv.getStack() == null) {
            return false;
        }
        String text = ep.text();
        for (CardView c : gv.getStack().values()) {
            if (c.getName() == null || c.getName().isEmpty() || !text.contains(c.getName()) || c.getRules() == null) {
                continue;
            }
            for (String rule : c.getRules()) {
                if (repeatRule(rule)) {
                    return true;
                }
            }
        }
        return false;
    }

    /** A rules line saying a mode may be chosen more than once. */
    public static boolean repeatRule(String rule) {
        return rule != null && Texts.plain(rule).toLowerCase(java.util.Locale.ROOT).contains("same mode more than once");
    }

    /** A later question of the same mode picker: some modes already chosen. */
    public static boolean isModeFollowUp(EnginePrompt ep) {
        if (ep.method() != ClientCallbackMethod.GAME_CHOOSE_ABILITY || ep.abilities() == null || !ep.text().startsWith("Choose mode")) {
            return false;
        }
        int[] c = Texts.selectedOf(ep.text());
        return c != null && c[0] > 0;
    }

    /** Every pass a priority prompt offers; each but nextStep is one of XMage's own long passes (see Room.longPassAction). */
    public static final List<String> PASS_UNTIL = List.of("nextStep", "stackEmpty", "endOfTurn", "myTurn",
            "endStep", "nextMain", "endStepBeforeMyTurn");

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
        /** choice: the first question of a "choose one or more" (several keys answer it; see Room.modeQueue). */
        public boolean modes;
        /** priority: shown while the player held priority; answering it uses the hold up. */
        public boolean held;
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
        Open open = openAsAsked(t, viewer, ep, id);
        // "{this}" in a question or its options is the name of the object asking.
        String text = open.json.has("text") && open.json.get("text").isJsonPrimitive() ? open.json.get("text").getAsString() : null;
        boolean inOptions = open.json.has("options") && open.json.get("options").toString().contains("{this}");
        if ((text != null && text.contains("{this}")) || inOptions) {
            UUID source = Texts.objectId(ep.options().get("secondMessage") instanceof String s ? s : null);
            if (source == null) {
                source = Texts.objectId(ep.html());
            }
            String name = nameInState(t, ep.view(), source);
            if (text != null) {
                open.json.addProperty("text", Texts.withThis(text, name));
            }
            if (inOptions) {
                for (com.google.gson.JsonElement e : open.json.getAsJsonArray("options")) {
                    JsonObject o = e.getAsJsonObject();
                    if (o.has("label")) {
                        o.addProperty("label", Texts.withThis(o.get("label").getAsString(), name));
                    }
                }
            }
        }
        return open;
    }

    /** The name of a visible object, or of a spell or ability's source on the stack; null when not known. */
    static String nameInState(Table t, GameView gv, UUID id) {
        if (id == null || gv == null) {
            return null;
        }
        List<Map<UUID, ? extends CardView>> zones = new ArrayList<>();
        zones.add(gv.getMyHand());
        for (PlayerView p : gv.getPlayers()) {
            zones.add(p.getBattlefield());
            zones.add(p.getGraveyard());
            zones.add(p.getExile());
        }
        for (Map<UUID, ? extends CardView> z : zones) {
            CardView c = z == null ? null : z.get(id);
            if (c != null) {
                return c.isFaceDown() ? null : c.getName();
            }
        }
        for (PlayerView p : gv.getPlayers()) {
            for (mage.view.CommandObjectView co : p.getCommandObjectList()) {
                if (id.equals(co.getId())) {
                    return co.getName();
                }
            }
        }
        for (CardView c : gv.getStack().values()) {
            if (id.equals(c.getId()) || id.equals(t.knowledge.cardOfSpell(c.getId()))) {
                return StateMapper.thisName(c);
            }
            if (c instanceof mage.view.StackAbilityView sa && sa.getSourceCard() != null && id.equals(sa.getSourceCard().getId())) {
                return StateMapper.thisName(c);
            }
        }
        return null;
    }

    private static Open openAsAsked(Table t, String viewer, EnginePrompt ep, String id) {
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
                    p.add("attackers", attackersOf(t, gv, me));
                } else {
                    kind = "priority";
                    p.addProperty("canPass", true);
                    JsonArray until = new JsonArray();
                    PASS_UNTIL.forEach(until::add);
                    p.add("passUntil", until);
                    // Whether XMage lists anything the player can do now but mana abilities: the table passes for
                    // a player with nothing (their setting), and never for one with something.
                    p.addProperty("canRespond", canRespond(gv));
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
                    int[] limits = pickLimits(Texts.selectedOf(text), ep.required(), offered, emptyOk(ep));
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
                int[] modes = modeCounter(ep);
                if (modes != null) {
                    // "Choose one or more": XMage asks for one mode at a time; the player chooses them all at once
                    // here, and the room answers XMage's next questions from that choice.
                    for (Map.Entry<UUID, String> e : ep.abilities().entrySet()) {
                        if (!isModeControl(e.getKey())) {
                            options.add(optionJson(e.getKey().toString(), t.display(e.getValue())));
                        }
                    }
                    // Confluences (CR 700.2d): a mode may be chosen more than once, and the answer repeats its key.
                    boolean repeats = modesRepeat(ep);
                    int max = repeats ? modes[1] : Math.min(modes[1], options.size());
                    // XMage offers "Done" before any mode is chosen only when none is a valid answer ("choose up to",
                    // or modes that may all be left out): min 0, answered with no keys.
                    boolean noneOk = ep.abilities().containsKey(mage.abilities.Modes.CHOOSE_OPTION_DONE_ID);
                    p.add("options", options);
                    p.addProperty("min", noneOk ? 0 : Math.min(Math.max(modes[2], 1), max));
                    p.addProperty("max", max);
                    if (repeats) {
                        p.addProperty("repeats", true);
                    }
                    open = new Open(id, kind, p, ep);
                    open.modes = true;
                } else {
                    for (Map.Entry<UUID, String> e : ep.abilities().entrySet()) {
                        // XMage's own "Cancel" entry is the prompt's cancel (cancellable below), not an option.
                        if (!Texts.plain(e.getValue()).equalsIgnoreCase("Cancel")) {
                            options.add(optionJson(e.getKey().toString(), t.display(e.getValue())));
                        }
                    }
                    p.add("options", options);
                    p.addProperty("min", 1);
                    p.addProperty("max", 1);
                    open = new Open(id, kind, p, ep);
                }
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
                if (gv != null && gv.getSpecial()) {
                    p.addProperty("special", true);     // delve, convoke or improvise can pay part of it
                }
                open = new Open(id, kind, p, ep);
                for (com.google.gson.JsonElement e : payable) {
                    open.offered.add(e.getAsString());
                }
            }
            case GAME_GET_AMOUNT -> {
                kind = "number";
                p.addProperty("min", ep.min());
                // XMage asks X with no upper bound (Integer.MAX_VALUE): a table needs a number it can show.
                p.addProperty("max", Math.max(ep.min(), Math.min(ep.max(), NUMBER_MAX)));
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
                distributeLimits(p, amounts, ep.min(), ep.max());
                JsonArray among = new JsonArray();
                keys.forEach(among::add);
                p.add("among", among);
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

    /**
     * A "distribute" question's numbers. XMage gives a range for the sum and, per row, a least, a most and a
     * starting amount. `min` stays for older tables: the least any single row must get.
     */
    static void distributeLimits(JsonObject p, List<MultiAmountMessage> amounts, int totalMin, int totalMax) {
        JsonArray limits = new JsonArray();
        int least = Integer.MAX_VALUE;
        for (MultiAmountMessage m : amounts) {
            int max = Math.max(m.min, Math.min(m.max, totalMax));
            JsonObject row = new JsonObject();
            row.addProperty("min", m.min);
            row.addProperty("max", max);
            row.addProperty("start", Math.max(m.min, Math.min(m.defaultValue, max)));
            limits.add(row);
            least = Math.min(least, m.min);
        }
        p.addProperty("total", totalMax);
        p.addProperty("totalMin", Math.max(0, Math.min(totalMin, totalMax)));
        p.addProperty("min", amounts.isEmpty() ? 0 : least);
        p.add("limits", limits);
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
        return pickLimits(counter, required, offered, null);
    }

    /**
     * Whether the engine takes "done" now (no more picks): XMage offers its "Done" button (option UI.right.btn.text)
     * only when the picks so far meet the target's minimum. Null when the question does not say (another button
     * text set by the card, or no options at all from an older path).
     */
    static Boolean emptyOk(EnginePrompt ep) {
        if (ep.method() != ClientCallbackMethod.GAME_TARGET || ep.options() == null) {
            return null;
        }
        Object right = ep.options().get("UI.right.btn.text");
        if (right == null) {
            // XMage sends targetZone with every target question; without "Done" the minimum is not met yet.
            return ep.options().containsKey("targetZone") ? Boolean.FALSE : null;
        }
        return "Done".equals(String.valueOf(right)) ? Boolean.TRUE : null;
    }

    /**
     * {min, max} of a pick. {@code emptyOk} is XMage's own word on whether no further pick is a valid answer: a
     * target cast with a spell is not "required" for a human player in XMage (so that the cast can be backed out of),
     * which alone would make Lightning Bolt's target look optional.
     */
    static int[] pickLimits(int[] counter, boolean required, int offered, Boolean emptyOk) {
        int max = 1;
        int min = required ? 1 : 0;
        if (emptyOk != null) {
            min = emptyOk ? 0 : 1;
        }
        if (counter != null) {
            int selected = counter[0];
            if (counter[1] < 0) {
                max = offered;                                  // any number
            } else if (counter[1] > selected) {
                max = counter[1] - selected;
            }
            if (counter[2] >= 0) {
                min = Math.max(0, counter[2] - selected);
                if (Boolean.FALSE.equals(emptyOk)) {
                    min = Math.max(1, min);
                } else if (Boolean.TRUE.equals(emptyOk)) {
                    min = 0;
                }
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
        if (ep.method() == ClientCallbackMethod.GAME_TARGET) {
            // Several triggers of one kind (Blood Artist's, one per death) ask the very same "Select a player" in a
            // row; each new one comes after the previous trigger went on the stack, so the game around it tells a new
            // question from the same one asked again after a refused answer.
            sb.append('|').append(viewDigest(ep.view()));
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
     * this lists every other player still in the game, their planeswalkers, and every battle the
     * seat does not protect (CR 506.2: a battle's own controller may attack it, its protector may not).
     */
    static JsonArray defenders(Table t, GameView gv, SeatMeta me) {
        JsonArray a = new JsonArray();
        if (gv == null) {
            return a;
        }
        for (PlayerView p : gv.getPlayers()) {
            if (p.hasLeft()) {
                continue;
            }
            boolean mine = me != null && p.getPlayerId().equals(me.playerId);
            String seat = t.seatOfPlayer(p.getPlayerId());
            if (seat != null && !mine) {
                a.add(seat);
            }
            for (PermanentView perm : p.getBattlefield().values()) {
                if (perm.isBattle() ? !protects(t, gv, me, perm, p) : perm.isPlaneswalker() && !mine) {
                    a.add(perm.getId().toString());
                }
            }
        }
        return a;
    }

    /**
     * Whether this seat protects the battle, controlled by {@code controller}. The protector comes from the game log;
     * before the log names one, a Siege's protector is an opponent of its controller: the only one with two players,
     * and with more anyone but the controller, so every other seat counts (XMage still refuses a wrong attack, and
     * the prompt then comes back with an error).
     */
    static boolean protects(Table t, GameView gv, SeatMeta me, PermanentView battle, PlayerView controller) {
        if (me == null) {
            return false;
        }
        String known = t.battleProtectors.get(Texts.nameKey(nullToEmpty(battle.getName())));
        if (known != null) {
            return known.equals(me.id);
        }
        if (controller.getPlayerId().equals(me.playerId)) {
            return false;
        }
        long playing = gv.getPlayers().stream().filter(x -> !x.hasLeft()).count();
        return playing <= 2;
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    /** Creatures attacking this seat or its permanents. */
    static JsonArray attackersOf(Table t, GameView gv, SeatMeta me) {
        JsonArray a = new JsonArray();
        if (gv == null || me == null) {
            return a;
        }
        // What this seat defends: itself, its planeswalkers, and the battles it protects (on anyone's battlefield);
        // not a battle it controls but someone else protects.
        Set<UUID> defended = new HashSet<>();
        for (PlayerView p : gv.getPlayers()) {
            boolean mine = p.getPlayerId().equals(me.playerId);
            for (PermanentView perm : p.getBattlefield().values()) {
                if (perm.isBattle() ? protects(t, gv, me, perm, p) : mine) {
                    defended.add(perm.getId());
                }
            }
        }
        for (CombatGroupView g : gv.getCombat()) {
            if (g.getDefenderId() != null && (g.getDefenderId().equals(me.playerId) || defended.contains(g.getDefenderId()))) {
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
     * A source auto-pay may use: one of its playable mana abilities costs nothing but tapping or untapping ("{T}: Add
     * {G}.", Sol Ring). Not a Treasure (it is sacrificed), not a Signet (it costs mana), not anything paying life.
     */
    static boolean isFreeManaSource(GameView gv, UUID id) {
        mage.players.PlayableObjectStats stats = gv.getCanPlayObjects() == null ? null : gv.getCanPlayObjects().getStats(id);
        return stats != null && stats.getPlayableAbilityNames().stream().anyMatch(Prompts::isTapOnlyManaAbility);
    }

    static boolean isTapOnlyManaAbility(String name) {
        if (!isManaAbility(name)) {
            return false;
        }
        String plain = Texts.plain(name);
        int colon = plain.indexOf(':');
        return colon > 0 && plain.substring(0, colon).replace("{T}", "").replace("{Q}", "").replaceAll("[\\s,]", "").isEmpty();
    }

    /** One source's mana for the cover check: how many mana it makes at once, and of which letters it can be. */
    record ManaUnit(int amount, Set<Character> letters) {
    }

    /** What a tap-only mana ability makes: "Add {C}{C}" is two of C, "Add {R} or {G}" one of R or G, "any color" one of WUBRG. */
    static ManaUnit made(String abilityName) {
        String text = Texts.plain(abilityName);
        int add = text.toLowerCase(java.util.Locale.ROOT).lastIndexOf("add");
        String made = add < 0 ? text : text.substring(add);
        Set<Character> letters = new java.util.TreeSet<>();
        if (made.toLowerCase(java.util.Locale.ROOT).contains("any color") || made.toLowerCase(java.util.Locale.ROOT).contains("any colour")) {
            letters.addAll(List.of('W', 'U', 'B', 'R', 'G'));
            return new ManaUnit(1, letters);
        }
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("\\{([WUBRGC])}").matcher(made);
        int count = 0;
        while (m.find()) {
            letters.add(m.group(1).charAt(0));
            count++;
        }
        boolean or = made.contains(" or ") || made.contains(",");
        return new ManaUnit(letters.isEmpty() ? 0 : or ? 1 : count, letters);
    }

    /**
     * Whether the free sources (see {@link #isFreeManaSource}) and the mana pool can pay the whole of what is left of
     * a cost such as "{2}{R}{R}". Cautious: a cost with X, hybrid, Phyrexian or snow symbols is never "covered".
     */
    static boolean freeSourcesCover(String cost, Map<Character, Integer> pool, List<ManaUnit> sources) {
        if (cost == null || cost.isBlank()) {
            return false;
        }
        java.util.regex.Matcher sym = java.util.regex.Pattern.compile("\\{([^}]+)}").matcher(cost);
        int generic = 0;
        List<Character> coloured = new ArrayList<>();
        while (sym.find()) {
            String x = sym.group(1);
            if (x.matches("[0-9]+")) {
                generic += Integer.parseInt(x);
            } else if (x.matches("[WUBRGC]")) {
                coloured.add(x.charAt(0));
            } else {
                return false;
            }
        }
        Map<Character, Integer> left = new HashMap<>(pool);
        List<int[]> units = new ArrayList<>();      // per source: amount left
        for (ManaUnit u : sources) {
            units.add(new int[]{u.amount()});
        }
        // Coloured symbols first, the colour fewest sources make first; each from the pool, else from the source
        // that makes the fewest colours.
        coloured.sort(java.util.Comparator.comparingLong(c -> sources.stream().filter(u -> u.letters().contains(c)).count()));
        for (char c : coloured) {
            if (left.getOrDefault(c, 0) > 0) {
                left.merge(c, -1, Integer::sum);
                continue;
            }
            int best = -1;
            for (int i = 0; i < sources.size(); i++) {
                if (units.get(i)[0] > 0 && sources.get(i).letters().contains(c)
                        && (best < 0 || sources.get(i).letters().size() < sources.get(best).letters().size())) {
                    best = i;
                }
            }
            if (best < 0) {
                return false;
            }
            units.get(best)[0]--;
        }
        int rest = left.values().stream().mapToInt(Integer::intValue).sum();
        for (int[] u : units) {
            rest += u[0];
        }
        return rest >= generic;
    }

    /** Whether a payment that just opened is paid by the bridge: the seat allows it, it is the seat's own cast, and free sources cover it. */
    static boolean paysWithoutAsking(boolean seatAllows, boolean ownCast, boolean freeSourcesCover) {
        return seatAllows && ownCast && freeSourcesCover;
    }

    /**
     * Whether a payment in progress is still the bridge's to make at the next payment question. One the bridge
     * started by itself ({@link #paysWithoutAsking}) goes on only while the seat's switch is on and the seat is
     * casting or activating: a flag left over from an earlier cast pays nothing. One the player asked for (a mana
     * answer with done, "pay the rest") goes on whatever the switch says.
     */
    static boolean goesOnPaying(boolean paying, boolean askedByPlayer, boolean seatAllows, boolean ownCast) {
        return paying && (askedByPlayer || (seatAllows && ownCast));
    }

    /**
     * The view a play (an act) is checked against: the seat's newest one when it says what can be played, else the
     * one the prompt came with. An undo changes what can be played without the engine asking again.
     */
    static GameView playView(GameView asked, GameView latest) {
        if (latest != null && latest.getCanPlayObjects() != null) {
            return latest;
        }
        return asked != null ? asked : latest;
    }

    /**
     * The prompt a seat has after a message from it failed in the bridge: the one open now; or, when the failed
     * handler had already closed the one it was answering and the engine has asked nothing since, that one again
     * (the engine still waits for its answer and would never ask twice).
     */
    static Open openAfterFailure(Open before, Open now, boolean engineAsking) {
        if (now != null) {
            return now;
        }
        return engineAsking ? null : before;
    }

    /**
     * What is wrong with a "distribute" answer, as a sentence for the player; null when it fits the numbers the prompt
     * carried ({@link #distributeLimits}: a least and a most per row, a range for the sum). A row left out counts 0.
     */
    static String distributeProblem(JsonObject prompt, List<String> keys, JsonObject amounts) {
        if (amounts == null) {
            return "The amounts are missing.";
        }
        for (String key : amounts.keySet()) {
            if (!keys.contains(key)) {
                return "One of the amounts is for something that is not part of this choice.";
            }
        }
        JsonArray limits = prompt.has("limits") && prompt.get("limits").isJsonArray() ? prompt.getAsJsonArray("limits") : null;
        long sum = 0;
        for (int i = 0; i < keys.size(); i++) {
            long value = 0;
            if (amounts.has(keys.get(i))) {
                com.google.gson.JsonElement e = amounts.get(keys.get(i));
                if (!e.isJsonPrimitive() || !e.getAsJsonPrimitive().isNumber()) {
                    return "Every amount must be a whole number.";
                }
                java.math.BigDecimal n;
                try {
                    n = e.getAsBigDecimal();
                } catch (NumberFormatException ex) {
                    return "Every amount must be a whole number.";
                }
                if (n.stripTrailingZeros().scale() > 0 || n.abs().compareTo(java.math.BigDecimal.valueOf(1_000_000)) > 0) {
                    return "Every amount must be a whole number.";
                }
                value = n.longValue();
            }
            int min = 0;
            int max = Integer.MAX_VALUE;
            if (limits != null && i < limits.size() && limits.get(i).isJsonObject()) {
                JsonObject row = limits.get(i).getAsJsonObject();
                min = row.has("min") ? row.get("min").getAsInt() : min;
                max = row.has("max") ? row.get("max").getAsInt() : max;
            }
            if (value < min || value > max) {
                return max == Integer.MAX_VALUE ? "No amount may be less than " + min + "."
                        : min == max ? "One of the amounts must be exactly " + min + "."
                        : "One of the amounts is outside its limits (" + min + " to " + max + ").";
            }
            sum += value;
        }
        if (!prompt.has("total")) {
            return null;
        }
        int total = prompt.get("total").getAsInt();
        int totalMin = prompt.has("totalMin") ? prompt.get("totalMin").getAsInt() : total;
        if (sum < totalMin || sum > total) {
            return totalMin == total ? "The amounts must add up to " + total + ". They add up to " + sum + "."
                    : "The amounts must add up to between " + totalMin + " and " + total + ". They add up to " + sum + ".";
        }
        return null;
    }

    /** The same for a mana prompt's game: the player's free sources on the battlefield and their pool. */
    static boolean freeSourcesCover(GameView gv, String cost) {
        if (gv == null || gv.getMyPlayer() == null || gv.getCanPlayObjects() == null) {
            return false;
        }
        List<ManaUnit> sources = new ArrayList<>();
        for (PermanentView perm : gv.getMyPlayer().getBattlefield().values()) {
            mage.players.PlayableObjectStats stats = gv.getCanPlayObjects().getStats(perm.getId());
            if (stats == null) {
                continue;
            }
            int amount = 0;
            Set<Character> letters = new java.util.TreeSet<>();
            for (String name : stats.getPlayableAbilityNames()) {
                if (isTapOnlyManaAbility(name)) {
                    ManaUnit u = made(name);
                    amount = Math.max(amount, u.amount());
                    letters.addAll(u.letters());
                }
            }
            if (amount > 0) {
                sources.add(new ManaUnit(amount, letters));
            }
        }
        ManaPoolView m = gv.getMyPlayer().getManaPool();
        Map<Character, Integer> pool = new HashMap<>();
        pool.put('W', m.getWhite());
        pool.put('U', m.getBlue());
        pool.put('B', m.getBlack());
        pool.put('R', m.getRed());
        pool.put('G', m.getGreen());
        pool.put('C', m.getColorless());
        return freeSourcesCover(cost, pool, sources);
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

    /**
     * Which pool colour "pay the rest" spends next, of the colours a mana prompt offers:
     * colourless first (it pays nothing but generic and {C}), then the others in the order
     * given. XMage puts a clicked colour on a symbol of that colour before a generic part.
     * Null when the pool offers nothing.
     */
    static String poolFirst(JsonArray pool) {
        if (pool == null || pool.isEmpty()) {
            return null;
        }
        for (com.google.gson.JsonElement e : pool) {
            if (e.getAsString().equals("C")) {
                return "C";
            }
        }
        return pool.get(0).getAsString();
    }

    /**
     * The one entry of XMage's "Choose spell or ability to play" picker when it has exactly one,
     * else null. That picker (HumanPlayer.activateAbility) lists the playable abilities of the
     * object just clicked and nothing else: no cancel entry, so with one entry the only answer
     * XMage acts on is that entry. Pickers for modes and other questions are left alone.
     */
    static UUID onlyAbilityToPlay(EnginePrompt ep) {
        if (ep.method() != ClientCallbackMethod.GAME_CHOOSE_ABILITY || ep.abilities() == null || ep.abilities().size() != 1
                || !ep.text().startsWith("Choose spell or ability to play")) {
            return null;
        }
        Map.Entry<UUID, String> only = ep.abilities().entrySet().iterator().next();
        return Texts.plain(only.getValue()).equalsIgnoreCase("Cancel") ? null : only.getKey();
    }

    public static JsonObject nullPrompt() {
        JsonObject m = new JsonObject();
        m.addProperty("t", "prompt");
        m.add("prompt", JsonNull.INSTANCE);
        return m;
    }
}
