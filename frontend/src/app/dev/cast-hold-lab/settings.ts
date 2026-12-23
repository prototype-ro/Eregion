/* The lab's one settings object: every control maps to one key. "A" reproduces the table as it is now. */

import type { CastHold, WordsSide } from "@/lib/play/castHold";

export interface LabSettings {
  /** Held card while paying. */
  mode: CastHold;
  /** Where the card is let go. */
  drop: "lands" | "empty" | "creatures";
  /** How the card reaches the field: dragged, or clicked up to the casting spot and cast. */
  gesture: "drag" | "lift";
  board: "crowded" | "light" | "packed";
  /** Size of the held card against its size on the field. */
  size: number;
  /** Where the spell's words and Undo go first. */
  words: WordsSide;
  view: "above" | "across";
  spell: "Hellrider" | "Fiery Confluence" | "Lightning Bolt";
  /** An opponent answers with a spell of their own while the player's waits on the stack. */
  response: boolean;
  /** The moment plays by itself, over and over. */
  loop: boolean;
  /** Milliseconds the payment waits before the first land is tapped. */
  wait: number;
}

export const TODAY: LabSettings = { mode: "stay", drop: "lands", gesture: "drag", board: "crowded", size: 1, words: "beside", view: "above", spell: "Hellrider", response: false, loop: true, wait: 2600 };

export interface Variant {
  letter: string;
  mode: CastHold;
  title: string;
  /** One line under the preview. */
  caption: string;
  /** For the videos' page, in Portuguese. */
  titlePt: string;
  captionPt: string;
  /** The held size that suits it. */
  size: number;
}

export const VARIANTS: Variant[] = [
  { letter: "A", mode: "stay", title: "Stay where dropped", caption: "Today. The card lies where it was let go, over whatever is under it.", titlePt: "A. Fica onde caiu", captionPt: "Hoje. A carta fica onde foi solta, por cima do que estiver embaixo.", size: 1 },
  { letter: "B", mode: "aside", title: "Glide aside", caption: "It glides to the nearest clear ground, off your lands and creatures.", titlePt: "B. Desliza para o lado", captionPt: "Desliza ate o lugar livre mais perto, fora das suas terras e criaturas.", size: 1 },
  { letter: "C", mode: "rise", title: "Rise and float", caption: "It rises above your rows, a little smaller, its shadow on the ground, until paid.", titlePt: "C. Sobe e flutua", captionPt: "Sobe acima das suas fileiras, um pouco menor, com a sombra no chao, ate pagar.", size: 0.9 },
  { letter: "D", mode: "spot", title: "Casting place", caption: "It always goes to the same casting place, where the stack is shown.", titlePt: "D. Lugar de conjurar", captionPt: "Vai sempre para o mesmo lugar de conjurar, onde a pilha aparece.", size: 1 },
  { letter: "E", mode: "ghost", title: "Ghost", caption: "It stays where dropped but turns faint, so the lands under it show; solid once paid.", titlePt: "E. Fantasma", captionPt: "Fica onde caiu mas fica transparente, as terras embaixo aparecem; volta solida ao pagar.", size: 1 },
  { letter: "F", mode: "hand", title: "Back over the hand", caption: "It waits raised just above your hand, then goes to the field once paid.", titlePt: "F. Volta sobre a mao", captionPt: "Espera levantada logo acima da mao, e vai para o campo depois de pago.", size: 1 },
  { letter: "BE", mode: "clear", title: "Chosen", caption: "The table now: on the field, glides clear of your permanents, faint where there is no room; click-cast lands there too.", titlePt: "Escolhida", captionPt: "A mesa agora: no campo, desliza para longe das suas permanentes, transparente quando nao ha espaco; o clique tambem pousa ali.", size: 1 },
];

export const PRESETS: Array<[string, LabSettings]> = VARIANTS.map((variant) => [variant.mode === "clear" ? "Chosen" : `${variant.letter}. ${variant.title}`, { ...TODAY, mode: variant.mode, size: variant.size }]);

export const variantOf = (mode: CastHold): Variant => VARIANTS.find((variant) => variant.mode === mode) ?? VARIANTS[0];

/** Settings from a link or a message: anything unknown falls back to TODAY. */
export function readSettings(raw: unknown): LabSettings {
  const given = raw && typeof raw === "object" ? (raw as Partial<Record<keyof LabSettings, unknown>>) : {};
  const pick = <K extends keyof LabSettings>(key: K, allowed: readonly LabSettings[K][]): LabSettings[K] => (allowed.includes(given[key] as LabSettings[K]) ? (given[key] as LabSettings[K]) : TODAY[key]);
  const size = typeof given.size === "number" && Number.isFinite(given.size) ? Math.max(0.5, Math.min(1.2, given.size)) : TODAY.size;
  const wait = typeof given.wait === "number" && Number.isFinite(given.wait) ? Math.max(800, Math.min(8000, given.wait)) : TODAY.wait;
  return {
    mode: pick("mode", ["stay", "aside", "rise", "spot", "ghost", "hand", "clear"]),
    drop: pick("drop", ["lands", "empty", "creatures"]),
    gesture: pick("gesture", ["drag", "lift"]),
    board: pick("board", ["crowded", "light", "packed"]),
    size,
    words: pick("words", ["beside", "above", "below"]),
    view: pick("view", ["above", "across"]),
    spell: pick("spell", ["Hellrider", "Fiery Confluence", "Lightning Bolt"]),
    response: typeof given.response === "boolean" ? given.response : TODAY.response,
    loop: typeof given.loop === "boolean" ? given.loop : TODAY.loop,
    wait,
  };
}
