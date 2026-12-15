/*
 * Which engine a new game is started on, and where its table lives. The engine choice is still open
 * (docs/play/TEAM.md), so nothing else in the browser names an engine: the lobby stores what this file says, and the
 * table page turns it back into an adapter (lib/play/connect.ts).
 */

/** The engine a host's "Start" asks for. "mock" until a real one is chosen; set NEXT_PUBLIC_PLAY_ENGINE to change it. */
export const PLAY_ENGINE: string = process.env.NEXT_PUBLIC_PLAY_ENGINE ?? "mock";

/** A fresh room name for a game about to start. The backend stores it without reading it. */
export function newRoomId(random: () => number = Math.random): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  let id = "";
  for (let i = 0; i < 12; i += 1) id += alphabet[Math.floor(random() * alphabet.length)];
  return id;
}

/**
 * What the host's Start sends. A real game runs on XMage behind the bridge, in a room named after the lobby code (the
 * table asks for its ticket by that code). A practice lobby starts a table that lives in the browser.
 */
export function startBody(code: string, mock: boolean): { engine: string; room: string } {
  return mock ? { engine: "mock", room: newRoomId() } : { engine: "xmage", room: code };
}

/**
 * The address of a started game's table.
 * `code` is the lobby it came from (the table reads seats and decks from it), `seats` how many players sit down,
 * `mockLobby` carries the lobby's own fake switch along so a faked lobby leads to a table that does not call the API.
 */
export function tableUrl(game: { engine: string; room: string }, options: { code?: string; seats: number; mockLobby?: boolean }): string {
  const query = new URLSearchParams();
  if (game.engine === "mock" || options.mockLobby) {
    query.set("mock", "1");
    query.set("seats", String(Math.max(2, Math.min(8, options.seats))));
  } else {
    query.set("engine", game.engine);
  }
  if (options.code) query.set("lobby", options.code);
  return `/play/t/${encodeURIComponent(game.room)}?${query.toString()}`;
}
