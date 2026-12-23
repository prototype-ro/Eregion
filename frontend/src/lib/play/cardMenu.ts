/*
 * What a card's menu offers (right click, a long press, Shift+F10): what the engine allows with this card right now,
 * then the ways to read it. Pure, so it can be tested without a browser. A left click is unchanged: it still does the
 * one obvious thing for the open question.
 */

import { t } from "./copy.ts";
import { cardManualEntries, type ManualRun } from "./manual.ts";
import type { GameObject, Prompt } from "./protocol.ts";
import type { Selection } from "./selection.ts";

/**
 * What a menu entry does. `choose` is what a left click does for the open question (attack, block, tap, pick).
 * `manual` sends an action by hand, `panel` opens one of the menu's panels to say more first (lib/play/manual.ts).
 */
export type MenuRun = { do: "act"; ability?: string; hold?: boolean; byHand?: boolean } | { do: "choose" } | { do: "inspect"; back?: boolean; text?: boolean } | { do: "pile"; name: string; to: "stack" | "spread" } | ManualRun;

export interface MenuEntry {
  key: string;
  label: string;
  run: MenuRun;
  /** Engine wording (an ability's text): drawn with mana symbols. */
  engine?: boolean;
  /** The heading of the group this entry starts or belongs to ("By hand"); written once, above its first entry. */
  group?: string;
}

/** The heading of the actions by hand in a menu. */
export const BY_HAND = "By hand";

export interface MenuInput {
  object: GameObject;
  /** The zone the card is in: hand, battlefield, command, graveyard, exile, library, stack, or shown (a prompt's own cards). */
  zone: string;
  prompt: Prompt | null;
  selection: Selection;
  /** Costs are paid without asking, so paying one by hand is worth offering. */
  autoPay: boolean;
  /** Offer the actions by hand the object's `manual` list holds (off for a spectator and in the opening hands). */
  manual?: boolean;
}

/** True when the card has another face to look at. */
export function hasOtherFace(object: GameObject): boolean {
  return !!object.image?.back || !!object.otherFace;
}

/** Which face the card's picture shows now. */
export function faceUp(object: GameObject): "front" | "back" {
  return object.image?.face ?? "front";
}

const isLand = (object: GameObject) => /\bLand\b/.test(object.typeLine);

/** The plain word for using a card that the engine gave no list of abilities for. */
function plainAct(object: GameObject, zone: string): string {
  if (zone === "battlefield") return t("card.menu.use");
  return isLand(object) ? t("card.menu.play") : t("card.menu.cast");
}

export function cardMenu({ object, zone, prompt, selection, autoPay, manual = true }: MenuInput): MenuEntry[] {
  const entries: MenuEntry[] = [];
  const id = object.id;
  if (prompt) {
    switch (prompt.kind) {
      case "priority": {
        if (!object.canAct) break;
        const actions = object.actions ?? [];
        // With one way to act, holding and paying by hand use that one; with several, they are chosen from the list.
        const only = actions.length === 1 ? { ability: actions[0].key } : {};
        if (actions.length > 0) for (const action of actions) entries.push({ key: `act:${action.key}`, label: action.label, run: { do: "act", ability: action.key }, engine: true });
        else entries.push({ key: "act", label: plainAct(object, zone), run: { do: "act" } });
        // Keeping priority after a spell or an ability, to answer it or add to it; a land does not use the stack.
        if (!isLand(object) || zone === "battlefield") {
          if (actions.length <= 1) entries.push({ key: "act:hold", label: zone === "battlefield" ? t("card.menu.useHold") : t("card.menu.castHold"), run: { do: "act", ...only, hold: true } });
        }
        if (autoPay && zone !== "battlefield" && !isLand(object)) entries.push({ key: "act:byHand", label: t("table.payByHand"), run: { do: "act", ...only, byHand: true } });
        break;
      }
      case "pick":
        if (prompt.objects.includes(id)) entries.push({ key: "choose", label: selection.picks.includes(id) ? t("card.menu.unchoose") : t("card.menu.choose"), run: { do: "choose" } });
        break;
      case "mana":
        if (prompt.payable.includes(id)) entries.push({ key: "choose", label: t("card.menu.tapForMana"), run: { do: "choose" } });
        break;
      case "attackers":
        if (prompt.canAttack.includes(id)) entries.push({ key: "choose", label: selection.attacks[id] ? t("card.menu.holdBack") : t("card.menu.attack"), run: { do: "choose" } });
        break;
      case "blockers":
        if (prompt.canBlock.includes(id)) entries.push({ key: "choose", label: selection.blocks[id] ? t("card.menu.noBlock") : t("card.menu.block"), run: { do: "choose" } });
        else if (prompt.attackers.includes(id) && selection.armed) entries.push({ key: "choose", label: t("card.menu.blockThis"), run: { do: "choose" } });
        break;
      default:
        break;
    }
  }
  // Reading the card is always on offer, also for a card face down to this player (its back, at least).
  entries.push({ key: "inspect", label: t("card.menu.inspect"), run: { do: "inspect" } });
  if (hasOtherFace(object)) entries.push({ key: "inspect:back", label: faceUp(object) === "back" ? t("card.menu.frontFace") : t("card.menu.backFace"), run: { do: "inspect", back: true } });
  if (object.rulesText || object.otherFace?.rulesText) entries.push({ key: "inspect:text", label: t("card.menu.rulesText"), run: { do: "inspect", text: true } });
  // What may be done to it by hand, after the rules' own actions and the ways to read it: only what the state lists.
  if (manual) for (const entry of cardManualEntries(object, zone)) entries.push({ ...entry, key: `hand:${entry.key}`, group: BY_HAND });
  return entries;
}
