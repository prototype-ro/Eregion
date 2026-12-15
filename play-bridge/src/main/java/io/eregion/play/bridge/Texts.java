package io.eregion.play.bridge;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Pure text helpers for what XMage sends as (HTML-ish) English text. */
public final class Texts {

    private Texts() {
    }

    private static final Pattern TAG = Pattern.compile("<[^>]*>");
    private static final Pattern OBJECT_ID = Pattern.compile("object_id='([0-9a-fA-F-]{36})'");
    private static final Pattern COST = Pattern.compile("^Pay\\s*((?:\\{[^}]+})+)");
    private static final Pattern SELECTED = Pattern.compile("\\(selected (\\d+)(?: of (\\d+))?(?:, min (\\d+))?\\)");
    private static final Pattern SHORT_ID = Pattern.compile("\\s*\\[[0-9a-f]{3}\\]");
    private static final Pattern SPACES = Pattern.compile("[ \\t\\u00A0]{2,}");
    private static final Pattern SPACE_AT_LINE_END = Pattern.compile("[ \\t]+(?=\\n)|(?<=\\n)[ \\t]+");
    private static final Pattern COST_THEN_NAME = Pattern.compile("^(Pay(?:\\s*\\{[^}]+})+)(?=[^\\s{])");
    private static final Pattern SYMBOL = Pattern.compile("\\{([^}]+)}");
    private static final Pattern COMMANDER_DAMAGE = Pattern.compile("did (\\d+) combat damage to player ([^.]+?)\\.?\\s*$");

    /** Text without tags and entities; line breaks kept as new lines. */
    public static String plain(String html) {
        if (html == null) {
            return "";
        }
        String s = html.replaceAll("(?i)<br\\s*/?>", "\n");
        s = TAG.matcher(s).replaceAll("");
        return s.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
                .replace("&quot;", "\"").replace("&#39;", "'").trim();
    }

    /** First object id that XMage embedded in a message ({@code <font object_id='...'>}), or null. */
    public static UUID objectId(String html) {
        if (html == null) {
            return null;
        }
        Matcher m = OBJECT_ID.matcher(html);
        while (m.find()) {
            try {
                return UUID.fromString(m.group(1));
            } catch (IllegalArgumentException e) {
                // 36 characters that are not an id: look further
            }
        }
        return null;
    }

    /** "Pay {1}{G}Thorn Lieutenant [ca6]" gives "{1}{G}"; "" when the text names no mana symbols. */
    public static String manaCost(String plainPayText) {
        Matcher m = COST.matcher(plainPayText == null ? "" : plainPayText.trim());
        return m.find() ? m.group(1) : "";
    }

    /**
     * {selected, total, min} from "(selected 1 of 3, min 2)"; total is -1 when the engine names no
     * upper limit ("(selected 1)": any number), min is -1 when absent; null when the text has no counter.
     */
    public static int[] selectedOf(String plainText) {
        Matcher m = SELECTED.matcher(plainText == null ? "" : plainText);
        if (!m.find()) {
            return null;
        }
        return new int[]{Integer.parseInt(m.group(1)), m.group(2) == null ? -1 : Integer.parseInt(m.group(2)),
                m.group(3) == null ? -1 : Integer.parseInt(m.group(3))};
    }

    /** The prompt text without the "(selected x of y)" counter, to recognise the same question asked again. */
    public static String withoutCounter(String plainText) {
        return SELECTED.matcher(plainText == null ? "" : plainText).replaceAll("").trim();
    }

    private static final java.util.regex.Pattern MANA_ABILITY =
            java.util.regex.Pattern.compile("(?i):.*\\badd\\b[^.]*(\\{[^}]+\\}|\\bmana\\b)");

    /** True for rules text of the "cost: Add {G}" / "...: Add one mana of any color" shape. */
    private static final Pattern MADE_SYMBOL = Pattern.compile("\\{([WUBRGC])}");

    /**
     * Whether a mana ability, read from its text, can make mana that pays part of a cost. An
     * ability whose mana cannot be read ("any color", "mana of any type", "for each...") counts
     * as able: a source is hidden only when it is sure to be useless.
     */
    public static boolean manaAbilityCanPay(String abilityText, String cost) {
        String text = plain(abilityText);
        int add = text.toLowerCase(Locale.ROOT).lastIndexOf("add");
        String made = add < 0 ? text : text.substring(add);
        if (made.toLowerCase(Locale.ROOT).contains("any") || made.toLowerCase(Locale.ROOT).contains("chosen")) {
            return true;
        }
        Matcher m = MADE_SYMBOL.matcher(made);
        boolean named = false;
        while (m.find()) {
            named = true;
            if (poolCanPay(cost, m.group(1))) {
                return true;
            }
        }
        return !named;
    }

    public static boolean isManaAbility(String abilityText) {
        return abilityText != null && MANA_ABILITY.matcher(plain(abilityText)).find();
    }

    /**
     * Text as a player reads it: XMage's three-character object tags (" [9ad]") removed, runs of
     * spaces made one, no spaces at line ends, and a space between a cost and the name that
     * follows it ("Pay {1}Sol Ring" becomes "Pay {1} Sol Ring").
     */
    public static String clean(String plainText) {
        if (plainText == null) {
            return "";
        }
        String s = SHORT_ID.matcher(plainText).replaceAll("");
        s = COST_THEN_NAME.matcher(s).replaceFirst("$1 ");
        s = SPACES.matcher(s).replaceAll(" ");
        s = SPACE_AT_LINE_END.matcher(s).replaceAll("");
        return s.trim();
    }

    /**
     * Whether one mana of a pool colour (W U B R G C) can go towards what is left of a cost such
     * as "{1}{B}{G}": a symbol of that colour, a hybrid or Phyrexian symbol that has it, or a
     * generic part ({1}, {X}). Snow and other special symbols count as generic.
     */
    public static boolean poolCanPay(String cost, String letter) {
        if (cost == null || letter == null || letter.length() != 1 || "WUBRGC".indexOf(letter.charAt(0)) < 0) {
            return false;
        }
        Matcher m = SYMBOL.matcher(cost);
        boolean any = false;
        while (m.find()) {
            any = true;
            for (String part : m.group(1).toUpperCase(Locale.ROOT).split("/")) {
                if (part.equals(letter)) {
                    return true;
                }
                if (!part.equals("P") && !part.matches("[WUBRGC]")) {
                    return true;        // generic: a number, X, snow...
                }
            }
        }
        return !any;                    // no symbols read from the text: do not hide anything
    }

    public record CommanderHit(int damage, String playerName) {
    }

    /** One rules line of a commander: "Commander did 7 combat damage to player ana_x1." */
    public static CommanderHit commanderDamage(String rulesLine) {
        Matcher m = COMMANDER_DAMAGE.matcher(plain(rulesLine));
        return m.find() ? new CommanderHit(Integer.parseInt(m.group(1)), m.group(2).trim()) : null;
    }

    /** Lower case, accents removed, typographic apostrophes straightened: for comparing card names. */
    public static String nameKey(String name) {
        String s = Normalizer.normalize(name == null ? "" : name, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return s.toLowerCase(Locale.ROOT).replace('’', '\'').trim();
    }

    /**
     * A user name the XMage server accepts (3 to 14 characters of a-z, 0-9 and _), made from the
     * display name plus a random tail, and not in {@code taken}.
     */
    public static String legalUserName(String displayName, Set<String> taken) {
        String base = nameKey(displayName).replaceAll("[^a-z0-9]", "");
        if (base.length() > 8) {
            base = base.substring(0, 8);
        }
        if (base.isEmpty()) {
            base = "p";
        }
        for (int i = 0; i < 1000; i++) {
            String tail = Integer.toString(ThreadLocalRandom.current().nextInt(36 * 36 * 36 * 36), 36);
            String name = base + "_" + "0000".substring(tail.length()) + tail;
            if (taken.add(name)) {
                return name;
            }
        }
        throw new IllegalStateException("no free user name");
    }

    /** Replaces every XMage user name by the player's display name. */
    public static String withDisplayNames(String text, Map<String, String> displayByUserName) {
        if (text == null) {
            return "";
        }
        if (displayByUserName.isEmpty()) {
            return text;
        }
        // One pass, longest name first: a display name that happens to contain another player's
        // user name is not replaced again.
        java.util.List<String> names = new java.util.ArrayList<>(displayByUserName.keySet());
        names.removeIf(String::isEmpty);
        if (names.isEmpty()) {
            return text;
        }
        names.sort((a, b) -> b.length() - a.length());
        StringBuilder alternation = new StringBuilder();
        for (String n : names) {
            alternation.append(alternation.length() == 0 ? "" : "|").append(Pattern.quote(n));
        }
        Matcher m = Pattern.compile(alternation.toString()).matcher(text);
        StringBuilder out = new StringBuilder();
        while (m.find()) {
            m.appendReplacement(out, Matcher.quoteReplacement(displayByUserName.get(m.group())));
        }
        m.appendTail(out);
        return out.toString();
    }
}
