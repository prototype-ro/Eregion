package io.eregion.play.bridge;

import mage.cards.ExpansionSet;
import mage.cards.Sets;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Which cards of a deck does this XMage build implement? Reads the TSV printed by
 * eregion_deck.sh on standard input (columns: board, qty, name, ...) and checks every
 * name against the set classes in mage-sets.jar (a card is listed there only when
 * XMage has code for it).
 *
 * Usage: CoverageCheck "<deck label>" < deck.tsv
 */
public final class CoverageCheck {

    static String key(String name) {
        String s = Normalizer.normalize(name, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return s.toLowerCase(Locale.ROOT).replace('’', '\'').trim();
    }

    public static void main(String[] args) throws Exception {
        String label = args.length > 0 ? args[0] : "deck";

        Set<String> known = new HashSet<>();
        int printings = 0;
        for (ExpansionSet set : Sets.getInstance().values()) {
            for (ExpansionSet.SetCardInfo c : set.getSetCardInfo()) {
                known.add(key(c.getName()));
                printings++;
            }
        }

        Map<String, int[]> perBoard = new LinkedHashMap<>();     // board -> {entries, known, copies, knownCopies}
        Map<String, List<String>> missing = new LinkedHashMap<>();
        try (BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = in.readLine()) != null) {
                String[] f = line.split("\t", -1);
                if (f.length < 3 || f[2].isBlank()) {
                    continue;
                }
                String board = f[0];
                int qty;
                try {
                    qty = Integer.parseInt(f[1].trim());
                } catch (NumberFormatException e) {
                    continue;
                }
                String name = f[2].trim();
                // Scryfall writes two-faced cards as "Front // Back"; XMage lists split cards
                // under the full name and the other layouts under the front face.
                String front = name.contains(" // ") ? name.substring(0, name.indexOf(" // ")) : name;
                boolean ok = known.contains(key(name)) || known.contains(key(front));
                int[] n = perBoard.computeIfAbsent(board, b -> new int[4]);
                n[0]++;
                n[2] += qty;
                if (ok) {
                    n[1]++;
                    n[3] += qty;
                } else {
                    missing.computeIfAbsent(board, b -> new ArrayList<>()).add(name);
                }
            }
        }

        System.out.println("== " + label + "  (XMage knows " + known.size() + " card names, " + printings + " printings)");
        int entries = 0;
        int ok = 0;
        for (Map.Entry<String, int[]> e : perBoard.entrySet()) {
            int[] n = e.getValue();
            System.out.printf("   %-12s %3d of %3d names known (%.1f%%), %d of %d copies%n",
                    e.getKey(), n[1], n[0], 100.0 * n[1] / n[0], n[3], n[2]);
            if (e.getKey().equals("commander") || e.getKey().equals("main")) {
                entries += n[0];
                ok += n[1];
            }
        }
        if (entries > 0) {
            System.out.printf("   DECK (commander + main): %d of %d names known = %.1f%%%n", ok, entries, 100.0 * ok / entries);
        }
        for (Map.Entry<String, List<String>> e : missing.entrySet()) {
            System.out.println("   missing in " + e.getKey() + ": " + String.join("; ", e.getValue()));
        }
    }
}
