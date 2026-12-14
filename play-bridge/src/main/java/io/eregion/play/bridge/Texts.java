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
    private static final Pattern SELECTED = Pattern.compile("\\(selected (\\d+) of (\\d+)(?:, min (\\d+))?\\)");
    private static final Pattern COMMANDER_DAMAGE = Pattern.compile("did (\\d+) combat damage to player (.+?)\\.?\\s*$");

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
        return m.find() ? UUID.fromString(m.group(1)) : null;
    }

    /** "Pay {1}{G}Thorn Lieutenant [ca6]" gives "{1}{G}"; "" when the text names no mana symbols. */
    public static String manaCost(String plainPayText) {
        Matcher m = COST.matcher(plainPayText == null ? "" : plainPayText.trim());
        return m.find() ? m.group(1) : "";
    }

    /** {selected, total, min} from "(selected 1 of 3, min 2)"; min is -1 when absent; null when the text has no counter. */
    public static int[] selectedOf(String plainText) {
        Matcher m = SELECTED.matcher(plainText == null ? "" : plainText);
        if (!m.find()) {
            return null;
        }
        return new int[]{Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)),
                m.group(3) == null ? -1 : Integer.parseInt(m.group(3))};
    }

    /** The prompt text without the "(selected x of y)" counter, to recognise the same question asked again. */
    public static String withoutCounter(String plainText) {
        return SELECTED.matcher(plainText == null ? "" : plainText).replaceAll("").trim();
    }

    private static final java.util.regex.Pattern MANA_ABILITY =
            java.util.regex.Pattern.compile("(?i):.*\\badd\\b[^.]*(\\{[^}]+\\}|\\bmana\\b)");

    /** True for rules text of the "cost: Add {G}" / "...: Add one mana of any color" shape. */
    public static boolean isManaAbility(String abilityText) {
        return abilityText != null && MANA_ABILITY.matcher(plain(abilityText)).find();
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
        String out = text;
        for (Map.Entry<String, String> e : displayByUserName.entrySet()) {
            out = out.replace(e.getKey(), e.getValue());
        }
        return out;
    }
}
