"""QA only: seeds `cards` and `card_printings` rows into a THROWAWAY Eregion database.

Names come from deck TSVs (columns: board, qty, name, mana_cost, mv, type_line, identity, ...) and
from the freeform test cards below. Each card gets a printing XMage knows (qa/Printings.java), so the
bridge resolves it exactly, and Scryfall-style image URLs for that printing.

Usage: python3 seed_cards.py <docker container> <out cards.json> <deck.tsv>...
Never point it at a shared database: it inserts rows with fixed ids.
"""
import json
import os
import subprocess
import sys
import uuid

CONTAINER, OUT, TSVS = sys.argv[1], sys.argv[2], sys.argv[3:]
QA = os.path.dirname(os.path.abspath(__file__))
BRIDGE = os.path.dirname(QA)
XMAGE_LIB = os.environ.get("XMAGE_LIB", os.path.expanduser("~/Developer/xmage-engine/dist/xmage/mage-server/lib"))

# Freeform prompt-test cards: name, mana cost, type line, oracle (short), power, toughness
FREEFORM = [
    ("Mana Confluence", "", "Land", "{T}, Pay 1 life: Add one mana of any color.", None, None),
    ("City of Brass", "", "Land", "Whenever City of Brass becomes tapped, it deals 1 damage to you. {T}: Add one mana of any color.", None, None),
    ("Forest", "", "Basic Land — Forest", "({T}: Add {G}.)", None, None),
    ("Island", "", "Basic Land — Island", "({T}: Add {U}.)", None, None),
    ("Mountain", "", "Basic Land — Mountain", "({T}: Add {R}.)", None, None),
    ("Swamp", "", "Basic Land — Swamp", "({T}: Add {B}.)", None, None),
    ("Plains", "", "Basic Land — Plains", "({T}: Add {W}.)", None, None),
    ("Sol Ring", "{1}", "Artifact", "{T}: Add {C}{C}.", None, None),
    ("Lightning Bolt", "{R}", "Instant", "Lightning Bolt deals 3 damage to any target.", None, None),
    ("Demonic Tutor", "{1}{B}", "Sorcery", "Search your library for a card, put that card into your hand, then shuffle.", None, None),
    ("Rampant Growth", "{1}{G}", "Sorcery", "Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.", None, None),
    ("Fact or Fiction", "{3}{U}", "Instant", "Reveal the top five cards of your library. An opponent separates those cards into two piles. Put one pile into your hand and the other into your graveyard.", None, None),
    ("Arc Lightning", "{2}{R}", "Sorcery", "Arc Lightning deals 3 damage divided as you choose among one, two, or three targets.", None, None),
    ("Fireball", "{X}{R}", "Sorcery", "This spell costs {1} more to cast for each target beyond the first. Fireball deals X damage divided evenly, rounded down, among any number of targets.", None, None),
    ("Earthquake", "{X}{R}", "Sorcery", "Earthquake deals X damage to each creature without flying and each player.", None, None),
    ("Abzan Charm", "{W}{B}{G}", "Instant", "Choose one — Exile target creature with power 3 or greater; or You draw two cards and you lose 2 life; or Distribute two +1/+1 counters among one or two target creatures.", None, None),
    ("Adaptive Automaton", "{3}", "Artifact Creature — Construct", "As Adaptive Automaton enters, choose a creature type. Other creatures you control of the chosen type get +1/+1.", "2", "2"),
    ("Soul Warden", "{W}", "Creature — Human Cleric", "Whenever another creature enters, you gain 1 life.", "1", "1"),
    ("Impact Tremors", "{1}{R}", "Enchantment", "Whenever a creature you control enters, Impact Tremors deals 1 damage to each opponent.", None, None),
    ("Hill Giant", "{3}{R}", "Creature — Giant", "", "3", "3"),
    ("Mind Rot", "{2}{B}", "Sorcery", "Target player discards two cards.", None, None),
    ("Grizzly Bears", "{1}{G}", "Creature — Bear", "", "2", "2"),
    ("Llanowar Elves", "{G}", "Creature — Elf Druid", "{T}: Add {G}.", "1", "1"),
    ("Jace Beleren", "{1}{U}{U}", "Legendary Planeswalker — Jace", "+2: Each player draws a card. −1: Target player draws a card. −10: Target player mills twenty cards.", None, None),
    ("Counterspell", "{U}{U}", "Instant", "Counter target spell.", None, None),
    ("Dark Ritual", "{B}", "Instant", "Add {B}{B}{B}.", None, None),
    ("Craw Wurm", "{4}{G}{G}", "Creature — Wurm", "", "6", "4"),
]


def primary(type_line):
    for t in ("Creature", "Planeswalker", "Battle", "Land", "Instant", "Sorcery", "Artifact", "Enchantment"):
        if t in type_line:
            return t
    return "Other"


def read_tsv(path):
    cards = {}
    header = None
    for line in open(path, encoding="utf-8"):
        cols = line.rstrip("\n").split("\t")
        if cols and cols[0] == "board":
            header = cols
            continue
        if header is None or len(cols) < 6:
            continue
        row = dict(zip(header, cols))
        if row["board"] not in ("main", "commander"):
            continue
        cards[row["name"]] = (row.get("mana_cost", ""), row.get("type_line", ""), row.get("oracle", ""),
                              row.get("identity", ""), row.get("commander_legality", "legal") or "legal")
    return cards


def main():
    wanted = {}
    for path in TSVS:
        for name, info in read_tsv(path).items():
            wanted[name] = info + (None, None)
    for name, cost, type_line, oracle, power, tough in FREEFORM:
        wanted.setdefault(name, (cost, type_line, oracle, "", "legal", power, tough))

    names = sorted(wanted)
    cp = f"{BRIDGE}/target/lib/*:{XMAGE_LIB}/*"
    res = subprocess.run(["java", "-cp", cp, f"{QA}/Printings.java"], input="\n".join(names), capture_output=True,
                         text=True, check=True)
    printing = {}
    for line in res.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) == 3:
            printing[parts[0]] = (parts[1], parts[2])
    unknown = [n for n in names if printing.get(n, ("?", "?"))[0] == "?"]

    sql = ["BEGIN;"]
    out = {}
    for name in names:
        cost, type_line, oracle, identity, legality, power, tough = wanted[name]
        set_code, number = printing.get(name, ("?", "?"))
        if set_code == "?":
            set_code, number = "unk", "0"
        s = set_code.lower()
        card_id = uuid.uuid5(uuid.NAMESPACE_URL, "eregion-qa-card:" + name)
        scry = uuid.uuid5(uuid.NAMESPACE_URL, "eregion-qa-printing:" + name)
        normal = f"https://api.scryfall.com/cards/{s}/{number}?format=image&version=normal"
        art = f"https://api.scryfall.com/cards/{s}/{number}?format=image&version=art_crop"
        mv = sum(int(x) if x.isdigit() else (0 if x in ("X", "Y") else 1)
                 for x in cost.replace("}", "").split("{") if x) if cost else 0
        q = lambda v: "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"
        back = " // " in name and primary(type_line) not in ("Instant", "Sorcery")
        sql.append(
            "INSERT INTO cards (id, scryfall_id, name, mana_cost, mana_value, type_line, primary_type, color_identity, oracle_text,"
            " set_code, collector_number, rarity, image_small, image_normal, image_art_crop, commander_legality, power, toughness,"
            " has_back_face, printings_fetched_at) VALUES ("
            f"{q(card_id)}, {q(scry)}, {q(name)}, {q(cost)}, {mv}, {q(type_line or 'Other')}, {q(primary(type_line))}, {q(identity)},"
            f" {q(oracle)}, {q(s)}, {q(number)}, 'common', {q(normal)}, {q(normal)}, {q(art)}, {q(legality)}, {q(power)}, {q(tough)},"
            f" {'true' if back else 'false'}, now()) ON CONFLICT DO NOTHING;")
        sql.append(
            "INSERT INTO card_printings (scryfall_id, card_id, set_code, collector_number, image_small, image_normal, image_art_crop)"
            f" VALUES ({q(scry)}, {q(card_id)}, {q(s)}, {q(number)}, {q(normal)}, {q(normal)}, {q(art)}) ON CONFLICT DO NOTHING;")
        out[name] = {"id": str(card_id), "set": s, "number": number}
    sql.append("COMMIT;")
    p = subprocess.run(["docker", "exec", "-i", CONTAINER, "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "eregion", "-d", "eregion"],
                       input="\n".join(sql), capture_output=True, text=True)
    if p.returncode != 0:
        print(p.stderr[:2000])
        sys.exit(1)
    json.dump(out, open(OUT, "w"), indent=1)
    print(f"seeded {len(names)} cards; names XMage does not know: {unknown}")


main()
