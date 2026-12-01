#!/usr/bin/env python3
"""Copy the card-art craft skills into the backend as plain reference text, one file per card kind.

The skills live in ~/.claude/skills/mtg-*/SKILL.md and are written for an interactive assistant: they tell it to read
other files, answer in a particular format, and some carry one deck's private lore. The app needs only the craft
itself, so this drops those parts and writes backend/src/main/resources/craft/<kind>.md.

Run it again whenever a skill changes:  python3 backend/scripts/sync_craft.py
"""
import re
import sys
from pathlib import Path

SKILLS = Path.home() / ".claude" / "skills"
OUT = Path(__file__).resolve().parent.parent / "src" / "main" / "resources" / "craft"

# kind -> skill folder
KINDS = {
    "method": "mtg-card-prompt-build",
    "land": "mtg-land-card-art",
    "dragon": "mtg-dragon-card-art",
    "enchantment": "mtg-enchantment-card-art",
    "instant": "mtg-instant-card-art",
    "sorcery": "mtg-sorcery-card-art",
    "artifact": "mtg-artifact-card-art",
}

# Sections about how the assistant works, not about the art: reading other files, reply format, follow-up habits,
# and one deck's private rules.
DROP_SECTION = re.compile(
    r"^(READ FIRST|INPUT|OUTPUT|LEARNING LOOP|LORE GATE|LORE CHECK|Vast Accord|Reference-gathering|Technical settings)",
    re.IGNORECASE,
)
# Lines that only make sense for one deck or point at files the app does not have.
DROP_LINE = re.compile(r"Kaalia|Vast Accord|Section [0-9]|SKILL\.md|/Users/|mtg-reskin", re.IGNORECASE)
REWRITE = [
    (re.compile(r"From the lore gate take only the frame"), "From the deck lore take only the frame"),
    (re.compile(r"Words like .*? mean nothing to it"), "Lore nouns mean nothing to it"),
    (re.compile(r", the last keeper of a Hold, an exile from the Accord"), ""),
    (re.compile(r"a Hold fixes anatomy class"), "the lore fixes anatomy class"),
    (re.compile(r" \(a Claimed dragon's second, corrupted head\)"), ""),
    (re.compile(r" \(Thaelvorn's one head per Hold\)"), ""),
    (re.compile(r"for Memory Hold,"), "for a wingless dragon,"),
    (re.compile(r"as the only way to carry the tier\. Use them only for Tier 3, and give"), "as the only way to carry an idea; give"),
]


def clean(text: str) -> str:
    text = re.sub(r"^---\n.*?\n---\n", "", text, flags=re.DOTALL)  # frontmatter
    out, skipping = [], False
    for line in text.splitlines():
        heading = re.match(r"^(#{2,3})\s+(.*)", line)
        if heading:
            skipping = bool(DROP_SECTION.match(heading.group(2).strip()))
        if skipping or DROP_LINE.search(line):
            continue
        for pattern, replacement in REWRITE:
            line = pattern.sub(replacement, line)
        out.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip() + "\n"


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    for kind, folder in KINDS.items():
        source = SKILLS / folder / "SKILL.md"
        if not source.exists():
            print(f"missing {source}", file=sys.stderr)
            return 1
        cleaned = clean(source.read_text(encoding="utf-8"))
        (OUT / f"{kind}.md").write_text(cleaned, encoding="utf-8")
        print(f"{kind:12} {len(cleaned):6} chars  <- {folder}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
