/*
 * The made-up player of the in-browser fakes (lobby and table look): one per tab, kept in sessionStorage, so a second
 * tab is a second player.
 */
export interface FakePlayer {
  id: string;
  displayName: string;
}

const USER_KEY = "eregion-play-fake-user";
let memoryUser: FakePlayer | null = null;

export function fakeUser(): FakePlayer {
  if (memoryUser) return memoryUser;
  try {
    const stored = JSON.parse(sessionStorage.getItem(USER_KEY) ?? "null") as FakePlayer | null;
    if (stored?.id) return (memoryUser = stored);
  } catch {
    // Falls through to a new one.
  }
  const number = Math.floor(1000 + Math.random() * 9000);
  memoryUser = { id: `fake-${number}-${Date.now().toString(36)}`, displayName: `Player ${number}` };
  try {
    sessionStorage.setItem(USER_KEY, JSON.stringify(memoryUser));
  } catch {
    // Kept in memory.
  }
  return memoryUser;
}
