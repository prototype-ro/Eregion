// Targets: what a pick may choose, said plainly, and a second look before a harmful spell hits the player's own side.
import { t } from "./copy.ts";
import type { GameObject, ObjectId, SeatId } from "./protocol.ts";

/** Words of rules text that hurt what they target: damage, destruction, exile, shrinking, bounce is left out. */
const HARM = /\bdeals? (?:\d+|x|that much|damage)\b|\bdamage to\b|\bdestroy\b|\bexile\b|\bgets? [-−](?:\d+|x)\/[-−](?:\d+|x)\b|\bsacrifices?\b/i;

/** Whether the spell or ability hurts what it targets, going by its rules text. */
export function harmful(source: GameObject | null | undefined): boolean {
  return !!source && HARM.test(source.rulesText ?? "");
}

/**
 * The one-line question before a harmful spell or ability is aimed at the player's own permanent, or at the player:
 * null when nothing needs asking.
 */
export function ownTargetQuestion(target: { object: GameObject } | { seat: SeatId }, you: SeatId | null, source: GameObject | null | undefined): string | null {
  if (you === null || !harmful(source)) return null;
  if ("seat" in target) return target.seat === you ? t("target.own.self") : null;
  return target.object.controller === you ? t("target.own.card", { card: target.object.name || t("target.kind.card") }) : null;
}

const KINDS = ["creature", "planeswalker", "battle", "artifact", "enchantment", "land"] as const;

/** What a pick may choose, from its candidates: "a creature or player on the battlefield". Null with nothing to choose. */
export function legalLine(objects: readonly GameObject[], seats: number): string | null {
  const kinds: string[] = [];
  for (const object of objects) {
    const type = (object.typeLine ?? "").toLowerCase();
    const kind = KINDS.find((one) => type.includes(one)) ?? "card";
    if (!kinds.includes(kind)) kinds.push(kind);
  }
  // A candidate of no known kind says nothing beside the known ones.
  if (kinds.length > 1 && kinds.includes("card")) kinds.splice(kinds.indexOf("card"), 1);
  if (seats > 0) kinds.push("player");
  if (kinds.length === 0) return null;
  const named = kinds.map((kind) => t(`target.kind.${kind}` as Parameters<typeof t>[0]));
  const words = named.length === 1 ? named[0] : t("target.list.or", { rest: named.slice(0, -1).join(", "), last: named.at(-1) ?? "" });
  return t(objects.length > 0 ? "target.legal.battlefield" : "target.legal.only", { kinds: words });
}

/** The pick's first line with what is legal after it ("Select" said as "Choose"); the rest of the text kept. */
export function pickTitle(text: string, legal: string | null): string {
  if (!legal) return text;
  const [first, ...rest] = text.split("\n");
  if (first.includes(legal)) return text;
  // A question that already names what it wants ("choose a creature") keeps its words; "any target" is spelled out.
  if (!/\bany target\b/i.test(first) && /\b(creature|planeswalker|player|permanent|artifact|enchantment|land|opponent)s?\b/i.test(first)) return [first.replace(/^select\b/i, t("target.choose")), ...rest].join("\n");
  const head = first.replace(/^select\b/i, t("target.choose")).replace(/[.:]\s*$/, "");
  return [t("target.header", { question: head, legal }), ...rest].join("\n");
}

/** Why a card tapped during a pick cannot be chosen, when that is worth saying: a spell still on the stack. */
export function notLegalWhy(object: GameObject, zone: string, candidates: readonly ObjectId[]): string | null {
  if (candidates.includes(object.id)) return null;
  if (zone === "stack") return t("target.notLegal.stack");
  return null;
}

/** A priority moment with something on the stack, in one sentence: what is happening and what the player can do. */
export function respondLine(top: GameObject | null | undefined, you: SeatId | null, playable: number): string | null {
  if (!top) return null;
  const card = top.name || t("respond.someSpell");
  if (top.controller === you) return t("respond.mine", { card });
  const what = t(top.kind === "spell" ? "respond.cast" : "respond.onStack", { card });
  return `${what} ${t(playable > 0 ? "respond.can" : "respond.cannot")}`;
}
