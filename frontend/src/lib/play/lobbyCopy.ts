/*
 * Lobby refusals in the words of the copy file (lib/play/copy.ts, keys lobby.error.*). The server's own reason is kept
 * for the cases the copy file has no line for: its 409s carry a readable sentence.
 */
import { t, type CopyKey } from "./copy.ts";
import type { DeckProblem, LobbySeat } from "./lobby.ts";
import type { RuleLevel } from "./ruleLevel.ts";

/** The table's rule level for actions by hand, as the lobby shows it: a name and one plain sentence. */
export const RULES_COPY = {
  title: "Rules",
  hostHint: "Choose how far players may fix things by hand during the game.",
  guestHint: "The host chooses how far players may fix things by hand.",
  fixed: "Set for this game.",
  levels: {
    strict: { name: "Strict", text: "The rules engine does everything; nothing can be done by hand." },
    relaxed: { name: "Relaxed", text: "Players may move cards, tap, add counters and change life by hand; anyone whose things it touches is asked first." },
    free: { name: "Free", text: "Players may do anything by hand without asking, as at a paper table." },
  } satisfies Record<RuleLevel, { name: string; text: string }>,
  saving: "Saving...",
} as const;

const PROBLEM_KEY: Record<string, CopyKey> = {
  gone: "lobby.deck.problem.gone",
  trashed: "lobby.deck.problem.trashed",
  unsaved: "lobby.deck.problem.unsaved",
  empty: "lobby.deck.problem.empty",
  size: "lobby.deck.problem.size",
  no_commander: "lobby.deck.problem.noCommander",
  too_many_commanders: "lobby.deck.problem.tooManyCommanders",
  commander_pair: "lobby.deck.problem.commanderPair",
  not_a_commander: "lobby.deck.problem.notACommander",
  copies: "lobby.deck.problem.copies",
  copies_limited: "lobby.deck.problem.copiesLimited",
  color_identity: "lobby.deck.problem.colorIdentity",
  banned: "lobby.deck.problem.banned",
  not_legal: "lobby.deck.problem.notLegal",
};

/** One reason a deck cannot be played, as a sentence. A code this build does not know still gets a plain line. */
export function deckProblemText(problem: DeckProblem): string {
  const key = PROBLEM_KEY[problem.code] ?? "lobby.deck.problem.other";
  const names = problem.cards.join(problem.code === "commander_pair" ? " and " : ", ");
  // The server names the first few cards and counts them all.
  const more = (problem.count ?? 0) - problem.cards.length;
  const cards = problem.cards.length > 0 && more > 0 ? t("lobby.deck.problem.more", { cards: names, count: more }) : names;
  return t(key, { count: problem.count ?? 0, limit: problem.limit ?? 0, cards });
}

/** The seats whose chosen deck cannot be played at this table. */
export function unplayableSeats<S extends Pick<LobbySeat, "deckId" | "deckPlayable">>(seats: S[]): S[] {
  return seats.filter((seat) => seat.deckId !== null && seat.deckPlayable === false);
}

/**
 * Why the game cannot start because of the decks, in one line: whose deck and what is wrong with it, or how many
 * when there are several (each seat says its own reason). Null when every chosen deck can be played.
 */
export function deckBlockText(seats: Pick<LobbySeat, "deckId" | "deckPlayable" | "deckProblems" | "displayName" | "you">[]): string | null {
  const bad = unplayableSeats(seats);
  if (bad.length === 0) return null;
  if (bad.length > 1) return t("lobby.start.decksNotPlayable", { count: bad.length });
  const reason = bad[0].deckProblems.map(deckProblemText).join(" ") || t("lobby.deck.problem.other");
  return bad[0].you ? t("lobby.ready.deckNotPlayable", { reason }) : t("lobby.start.deckNotPlayable", { player: bad[0].displayName, reason });
}

/** What was being tried, for the statuses that mean different things in different places. */
export type LobbyAttempt = "load" | "join" | "seat" | "start" | "other";

/** `status` is the HTTP status of the refusal, or null when no answer came back at all. */
export function lobbyErrorText(status: number | null, message: string, attempt: LobbyAttempt = "other"): string {
  if (status === null || status === 0) return t("lobby.error.network");
  if (status === 401) return t("lobby.error.signedOut");
  if (status === 404) return t("lobby.error.notFound");
  if (status === 429) return t("lobby.error.tooManyTries");
  if (status === 403 && attempt === "join") return t("lobby.error.kicked");
  const said = message.toLowerCase();
  if (status === 409) {
    if (said.includes("full")) return t("lobby.error.full");
    if (said.includes("already started") || said.includes("has started")) return t("lobby.error.started");
    if (said.includes("closed") || said.includes("no longer open")) return t("lobby.error.closed");
    if (said.includes("10 open") || said.includes("too many")) return t("lobby.error.tooManyLobbies");
  }
  if ((status === 400 || status === 409) && attempt === "seat" && said.includes("deck") && said.includes("ready")) return t("lobby.error.readyNoDeck");
  if (status === 403 && said.includes("not yours")) return t("lobby.error.deckNotYours");
  return message || t("lobby.error.unknown");
}
