/* Invite links and codes. Pure, so it is tested under Node (lobby.test.ts). */

/** The address of a lobby inside this site. `mock` keeps the fake switch on the link. */
export function lobbyPath(code: string, mock = false): string {
  return `/play/l/${encodeURIComponent(code)}${mock ? "?mock=1" : ""}`;
}

/** Reads a code out of what a player pasted: the bare code, or a whole invite link. Null when there is none in it. */
export function parseInvite(text: string): string | null {
  const trimmed = text.trim();
  const fromLink = /\/play\/l\/([A-Za-z0-9_-]{4,32})/.exec(trimmed);
  if (fromLink) return fromLink[1];
  return /^[A-Za-z0-9_-]{4,32}$/.test(trimmed) ? trimmed : null;
}
