/*
 * Lobby refusals in the words of the copy file (lib/play/copy.ts, keys lobby.error.*). The server's own reason is kept
 * for the cases the copy file has no line for: its 409s carry a readable sentence.
 */
import { t } from "./copy.ts";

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
