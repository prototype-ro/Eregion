/*
 * What the world lab keeps on this device: the dropped pictures in IndexedDB (they are too large for localStorage),
 * the settings in localStorage. Nothing leaves the browser.
 */

import { GUESS, LIGHT_GUESS, type Guides, type LabLight } from "@/lib/play/worldLab";
import type { ViewKey } from "@/lib/play/worlds";

export type Slot = ViewKey | "sleeve";
export const SLOTS: readonly Slot[] = ["above", "across", "sleeve"];

const DB = "eregion-world-lab";
const STORE = "files";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export const readFile = (slot: Slot) => run<Blob | undefined>("readonly", (store) => store.get(slot));
export const writeFile = (slot: Slot, file: Blob) => run("readwrite", (store) => store.put(file, slot));
export const dropFile = (slot: Slot) => run("readwrite", (store) => store.delete(slot));

export interface LabSettings {
  name: string;
  view: ViewKey;
  guides: Record<ViewKey, Guides>;
  light: LabLight;
  zoneFrames: boolean;
  crowded: boolean;
}

export const DEFAULTS: LabSettings = { name: "New world", view: "above", guides: GUESS, light: LIGHT_GUESS, zoneFrames: false, crowded: false };

const KEY = "eregion.dev.worldLab";

export function loadLab(): LabSettings {
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Partial<LabSettings> | null;
    if (!stored || typeof stored !== "object") return DEFAULTS;
    return {
      ...DEFAULTS,
      ...stored,
      view: stored.view === "across" ? "across" : "above",
      guides: { above: { ...GUESS.above, ...stored.guides?.above }, across: { ...GUESS.across, ...stored.guides?.across } },
      light: { ...LIGHT_GUESS, ...stored.light },
    };
  } catch {
    return DEFAULTS;
  }
}

export function storeLab(settings: LabSettings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // No storage: the settings last for this visit.
  }
}
