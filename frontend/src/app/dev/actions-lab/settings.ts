/* The lab's one settings object: every control maps to one key. "Today" reproduces the table as it is now. */

export interface Settings {
  world: "drevan" | "wasteland";
  /** Play confirm. lift: a click lifts the card to the casting spot with Cast and Cancel beside it. arm: a click arms
   *  it, a click on the battlefield casts. hold: press and hold the card until its line fills. */
  confirm: "lift" | "arm" | "hold";
  confirmWhen: "always" | "targets" | "off";
  /** Dragging a card onto the battlefield plays it at once (the deliberate gesture needs no confirm). */
  dragPlay: boolean;
  /** Where choices open: at the thing being decided, a centred focus panel, or the lower band (today). */
  choices: "at" | "focus" | "side";
  /** Shape of mana colour options when they open at the land. */
  manaShape: "arc" | "radial" | "row";
  /** Choose one or more: all modes in one picker with the life summed, or one question per mode (today, XMage). */
  modePicker: "all" | "oneByOne";
  /** How the stack and what resolves are shown. */
  spotlight: "centre" | "stage" | "column";
  /** Spotlight card height, percent of the board's height. */
  spotSize: number;
  /** How much the board darkens behind a spotlight or a focus panel, percent. */
  dim: number;
  /** How long a resolved effect stays visible, milliseconds. */
  linger: number;
  /** Lines from a spell to its targets. */
  arrows: boolean;
  /** Triggers and responses: a banner at the top, only in the spotlight, or only in the log (today). */
  announce: "banner" | "spot" | "log";
  /** Triggers you have no decision on: stop and ask you to pass (today), or resolve with a brief announcement. */
  quietTriggers: "stop" | "brief";
  handCount: "corner" | "hand" | "both" | "off";
  sizeAlert: "line" | "count" | "off";
  /** Discard to hand size: chosen cards lift in the hand, or the hand spreads over the board. */
  discard: "lift" | "spread";
  /** Undo while casting and paying: in the band, beside the casting card, both, or none (today). */
  undo: "band" | "spot" | "both" | "off";
  /** Seconds "Ask to take back" stays open after something resolves. */
  undoWindow: number;
  /** Identical tokens: stack all, stack non-creatures only (Treasures, Clues, Food), or spread all. Per viewer. */
  tokenStacks: "all" | "noncreature" | "spread";
  /** offset: a tight pile with its edges showing and the count on the hanging tab. numeral: one card, a large count
   *  standing beside it. ribbon: slivers of each token side by side, count on the tab. */
  pileStyle: "offset" | "numeral" | "ribbon";
  /** Opponents answer by themselves after a moment. */
  autoplay: boolean;
  /** Keys written beside answers. */
  keys: boolean;
}

export const TODAY: Settings = {
  world: "drevan",
  confirm: "lift",
  confirmWhen: "off",
  dragPlay: false,
  choices: "side",
  manaShape: "arc",
  modePicker: "oneByOne",
  spotlight: "column",
  spotSize: 40,
  dim: 0,
  linger: 2400,
  arrows: false,
  announce: "log",
  quietTriggers: "stop",
  handCount: "off",
  sizeAlert: "off",
  discard: "lift",
  undo: "off",
  undoWindow: 6,
  tokenStacks: "spread",
  pileStyle: "offset",
  autoplay: true,
  keys: true,
};

export const PRESETS: Array<[string, Settings]> = [
  ["Today", TODAY],
  [
    "At the thing",
    { ...TODAY, confirm: "lift", confirmWhen: "always", dragPlay: true, choices: "at", manaShape: "arc", modePicker: "all", spotlight: "centre", spotSize: 38, dim: 45, arrows: true, announce: "banner", quietTriggers: "brief", handCount: "both", sizeAlert: "line", discard: "lift", undo: "both", tokenStacks: "noncreature", pileStyle: "offset" },
  ],
  [
    "Centre focus",
    { ...TODAY, confirm: "lift", confirmWhen: "always", dragPlay: true, choices: "focus", modePicker: "all", spotlight: "centre", spotSize: 44, dim: 62, arrows: true, announce: "spot", quietTriggers: "stop", handCount: "hand", sizeAlert: "line", discard: "spread", undo: "band", tokenStacks: "all", pileStyle: "numeral" },
  ],
  [
    "Light touch",
    { ...TODAY, confirm: "arm", confirmWhen: "targets", dragPlay: true, choices: "at", manaShape: "radial", modePicker: "all", spotlight: "stage", spotSize: 30, dim: 22, arrows: true, announce: "banner", quietTriggers: "brief", handCount: "hand", sizeAlert: "count", discard: "lift", undo: "spot", tokenStacks: "noncreature", pileStyle: "ribbon" },
  ],
  [
    "Hold to play",
    { ...TODAY, confirm: "hold", confirmWhen: "always", dragPlay: true, choices: "at", manaShape: "row", modePicker: "all", spotlight: "stage", spotSize: 32, dim: 30, arrows: true, announce: "banner", quietTriggers: "brief", handCount: "both", sizeAlert: "line", discard: "spread", undo: "both", tokenStacks: "noncreature", pileStyle: "offset" },
  ],
];

/** One question at a time, for the side-by-side view: the key that varies and its values. */
export const COMPARE: Record<string, { key: keyof Settings; values: Array<[string, string]> }> = {
  confirm: { key: "confirm", values: [["lift", "A. Lift and confirm"], ["arm", "B. Arm, click battlefield"], ["hold", "C. Press and hold"]] },
  choices: { key: "choices", values: [["at", "At the thing"], ["focus", "Centre focus"], ["side", "Side band (today)"]] },
  spotlight: { key: "spotlight", values: [["centre", "Spotlight centre"], ["stage", "Stage between rows"], ["column", "Right column (today)"]] },
  announce: { key: "announce", values: [["banner", "Banner"], ["spot", "In the spotlight"], ["log", "Log only (today)"]] },
  discard: { key: "discard", values: [["lift", "Lift in hand"], ["spread", "Spread over board"]] },
  undo: { key: "undo", values: [["band", "In the band"], ["spot", "Beside the card"], ["off", "None (today)"]] },
  tokenStacks: { key: "tokenStacks", values: [["all", "Stack all"], ["noncreature", "Stack non-creatures"], ["spread", "Spread all"]] },
  pileStyle: { key: "pileStyle", values: [["offset", "A. Offset pile"], ["numeral", "B. Numeral beside"], ["ribbon", "C. Ribbon"]] },
};
