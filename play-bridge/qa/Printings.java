import mage.cards.ExpansionSet;
import mage.cards.Sets;
import mage.constants.SetType;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * QA helper: for each card name on standard input (one per line) prints
 * "name TAB set TAB collectorNumber" with a printing XMage has, preferring a regular
 * expansion or core set (latest first), so the seeded test cards resolve exactly in the bridge.
 * Unknown names print "name TAB ? TAB ?".
 *
 * java -cp "target/lib/*:$XMAGE_LIB/*" qa/Printings.java < names.txt
 */
public class Printings {
    record P(String name, String set, String number, SetType type, Date released) {
    }

    static String key(String name) {
        String s = Normalizer.normalize(name, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return s.toLowerCase(Locale.ROOT).replace('’', '\'').trim();
    }

    static int rank(SetType t) {
        return switch (t) {
            case EXPANSION, CORE -> 0;
            case SUPPLEMENTAL, SUPPLEMENTAL_STANDARD_LEGAL, SUPPLEMENTAL_MODERN_LEGAL -> 1;
            case MAGIC_ONLINE -> 4;
            case JOKE_SET, CUSTOM_SET -> 9;
            default -> 2;
        };
    }

    public static void main(String[] args) throws Exception {
        Map<String, List<P>> idx = new HashMap<>();
        for (ExpansionSet set : Sets.getInstance().values()) {
            for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
                idx.computeIfAbsent(key(c.getName()), k -> new ArrayList<>())
                        .add(new P(c.getName(), set.getCode(), c.getCardNumber(), set.getSetType(), set.getReleaseDate()));
            }
        }
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        String line;
        while ((line = in.readLine()) != null) {
            String name = line.trim();
            if (name.isEmpty()) {
                continue;
            }
            List<P> all = idx.get(key(name));
            if (all == null && name.contains(" // ")) {
                all = idx.get(key(name.substring(0, name.indexOf(" // "))));
            }
            if (all == null || all.isEmpty()) {
                System.out.println(name + "\t?\t?");
                continue;
            }
            P best = null;
            for (P p : all) {
                if (!p.number().matches("\\d+[a-z]?")) {
                    continue;
                }
                if (best == null || rank(p.type()) < rank(best.type())
                        || (rank(p.type()) == rank(best.type()) && p.released() != null && best.released() != null
                        && p.released().after(best.released()))) {
                    best = p;
                }
            }
            if (best == null) {
                best = all.get(0);
            }
            System.out.println(name + "\t" + best.set() + "\t" + best.number());
        }
    }
}
