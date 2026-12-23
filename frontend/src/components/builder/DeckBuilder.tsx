"use client";

import { CaretUp, GlobeSimple, ImageSquare, LockSimple, PencilSimpleLine, SlidersHorizontal } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Presence } from "@/components/motion/Presence";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { ExportDialog } from "@/components/ExportDialog";
import { api, ApiError, PATIENT_TIMEOUT_MS } from "@/lib/api";
import { entryName, entryOf, nextEntry, proxyKey } from "@/lib/entries";
import { allTags, flatGroup, GROUP_MODES, groupLines, lineKey, SORT_MODES, type GroupMode, type SortDirection, type SortMode } from "@/lib/groups";
import { checkLegality } from "@/lib/legality";
import { customArtUrl } from "@/lib/links";
import { computeStats } from "@/lib/stats";
import { loginUrl } from "@/lib/auth";
import { clearDraft, loadDraft, newestDraft, saveDraft, type RecoveredDraft } from "@/lib/draft";
import { inheritArt } from "@/lib/importArt";
import { canApplyInPlace } from "@/lib/versions";
import { AUTOSAVE_DELAY_MS, autosaveDecision, type LastTry } from "@/lib/autosave";
import { btn, tag } from "@/lib/ui";
import type { Board, Card, DeckCardLine, DeckDetail, Branch, CustomPrinting, Printing, Timeline, VersionDetail, Visibility } from "@/lib/types";
import { CardList } from "./CardList";
import { ProxyPanel } from "./ProxyPanel";
import { ProxiesSection } from "./ProxiesSection";
import { LoreDialog } from "./LoreDialog";
import { useProxies } from "@/lib/useProxies";
import { useFeatures } from "@/lib/features";
import { SampleHand } from "@/components/SampleHand";
import { PrintChecklist } from "@/components/PrintChecklist";
import { DisplayName } from "@/components/DisplayName";
import { ShoppingList } from "@/components/ShoppingList";
import { ownedCopies } from "@/lib/collection";
import { DescriptionDialog } from "./DescriptionDialog";
import { VisibilityDialog } from "./VisibilityDialog";
import { CardMenu, type MenuTarget } from "./CardMenu";
import { CardPeek } from "./CardPeek";
import { CardPreview } from "./CardPreview";
import { AdvancedSearch } from "./AdvancedSearch";
import { CardSearch } from "./CardSearch";
import { CommandDock } from "./CommandDock";
import { atmosphereAccent, HeaderAtmosphere, PageAtmosphere } from "./Atmosphere";
import { SideBoards, type SideBoard } from "./SideBoards";
import { CardGallery, CardStacks } from "./CardViews";
import { ImportDialog, type ImportedCard } from "./ImportDialog";
import { PrintingPicker } from "./PrintingPicker";
import { StatsSection } from "./StatsSection";
import { TagEditor } from "./TagEditor";
import { BranchesDialog } from "./BranchesDialog";
import { BranchMenu } from "./BranchMenu";
import { CardHistoryDialog } from "./CardHistoryDialog";
import { MergeDialog } from "./MergeDialog";
import { SortDirectionButton } from "./SortDirectionButton";
import { VersionActions } from "./VersionActions";
import { lineName } from "@/lib/lineName";
import { savePreferences, setVariants, usePreferences } from "@/lib/preferences";
import { type Backdrop, deckBackdrop } from "@/lib/backdrop";
import { DeckBackdrop } from "@/components/DeckBackdrop";
import { BackdropDialog } from "./BackdropDialog";
import { Tour } from "@/components/tour/Tour";
import { DECK_TOUR } from "@/lib/tour";
import { RecentChanges } from "./RecentChanges";
import { VersionTimeline } from "./VersionTimeline";
import { exportDeck } from "@/lib/export";

type ViewMode = "list" | "stacks" | "gallery";

const VIEWS: Array<[ViewMode, string]> = [
  ["list", "List"],
  ["stacks", "Stacks"],
  ["gallery", "Gallery"],
];

const MAX_QUANTITY = 99;
const VIEW_KEY = "eregion-deck-view";
const SIZE_KEY = "eregion-card-size";
const GROUP_KEY = "eregion-deck-group";
const SORT_KEY = "eregion-deck-sort";
const SORT_DIR_KEY = "eregion-deck-sort-direction";
const SIZE_MIN = 120;
const SIZE_MAX = 360;
const SIZE_DEFAULT = 190;
const TIMELINE_KEY = "eregion-timeline-open";
const COLLECTION_KEY = "eregion-collection-check";
const AUTOSAVE_KEY = "eregion-deck-autosave";

function lineFromCard(card: Card, board: Board, quantity = 1): DeckCardLine {
  return {
    cardId: card.id,
    name: card.name,
    manaCost: card.manaCost,
    manaValue: card.manaValue,
    primaryType: card.primaryType,
    typeLine: card.typeLine,
    colors: card.colors,
    colorIdentity: card.colorIdentity,
    oracleText: card.oracleText,
    commanderLegality: card.commanderLegality,
    rarity: card.rarity,
    artist: card.artist,
    imageSmall: card.imageSmall,
    imageNormal: card.imageNormal,
    imageArtCrop: card.imageArtCrop,
    hasBackFace: card.hasBackFace ?? false,
    gameChanger: card.gameChanger ?? false,
    printingId: card.scryfallId,
    customPrintingId: null,
    setCode: card.setCode,
    setName: card.setName,
    collectorNumber: card.collectorNumber,
    priceUsd: card.priceUsd,
    board,
    quantity,
    owned: 0,
    tags: [],
    role: card.role ?? null,
    roleSource: card.roleSource ?? null,
    secondaryRoles: card.secondaryRoles ?? [],
  };
}

/** Order-independent fingerprint of a card list, used to tell whether the draft changed. */
const signature = (lines: DeckCardLine[]) =>
  lines
    .map((line) => `${lineKey(line)}:${line.quantity}:${line.printingId}:${line.customPrintingId ?? ""}:${[...line.tags].sort().join("|")}`)
    .sort()
    .join(",");

const field =
  "min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-line bg-surface px-4 text-sm text-ink placeholder:text-muted focus:border-ink focus:outline-none";

/** Removes one copy of a line, dropping the line when that was the last copy. */
function takeOne(lines: DeckCardLine[], target: DeckCardLine): DeckCardLine[] {
  return lines.flatMap((line) => {
    if (lineKey(line) !== lineKey(target)) return [line];
    return line.quantity > 1 ? [{ ...line, quantity: line.quantity - 1 }] : [];
  });
}

/** Joins lines that ended up with the same card on the same board. */
function mergeAll(lines: DeckCardLine[]): DeckCardLine[] {
  const merged = new Map<string, DeckCardLine>();
  for (const line of lines) {
    const seen = merged.get(lineKey(line));
    merged.set(lineKey(line), seen ? { ...seen, quantity: Math.min(MAX_QUANTITY, seen.quantity + line.quantity) } : line);
  }
  return [...merged.values()];
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice just is not remembered.
  }
}

function autosaveChoice(): boolean {
  try {
    return localStorage.getItem(AUTOSAVE_KEY) !== "off";
  } catch {
    return true;
  }
}

/** The draft as the server answers it. */
interface ServerDraft {
  baseVersion: number | null;
  lines: DeckCardLine[];
  updatedAt: string;
}

interface Props {
  deck: {
    id: string;
    name: string;
    format: string;
    visibility: Visibility;
    publishedVersion: number | null;
    description: string;
    publicHistory: boolean;
    declaredBracket?: number | null;
  };
  /** The version opened in the builder. Null for a deck with no saved version yet. */
  version: VersionDetail | null;
  timeline: Timeline;
  /** How many copies of each card the user owns, by card id. */
  owned: Map<string, number>;
  /** Called with the new version number after a successful save. */
  onSaved: (versionNumber: number) => void;
  onSelectVersion: (versionNumber: number) => void;
  /** Reloads the deck, its timeline and the open version after branches changed. */
  onReload: () => void;
  /**
   * The version that was just deleted and can still be undone. It lives in the page, because deleting a version opens
   * another one, which remounts the builder and would otherwise throw the Undo pill away.
   */
  undoDelete: number | null;
  onUndoDeleteChange: (versionNumber: number | null) => void;
}

/** How many changes to the draft Undo can step back through. */
const UNDO_STEPS = 50;

export function DeckBuilder({ deck, version, timeline, owned, onSaved, onSelectVersion, onReload, undoDelete, onUndoDeleteChange: setUndoDelete }: Props) {
  const baseLines = useMemo(() => version?.cards ?? [], [version]);

  const [lines, setLines] = useState<DeckCardLine[]>(baseLines);
  const versionNumber = version?.versionNumber ?? 0;
  // Edits kept from an earlier visit that ended before they were saved. Offered once, then restored or dropped.
  const keptHere = (number: number, base: DeckCardLine[]): RecoveredDraft | null => {
    const kept = loadDraft(deck.id, number, signature(base));
    return kept && signature(kept.lines) !== signature(base) ? { lines: kept.lines, savedAt: kept.savedAt, baseVersion: number || null } : null;
  };
  const [localDraft, setLocalDraft] = useState(() => keptHere(versionNumber, baseLines));
  const [autosave, setAutosave] = useState(autosaveChoice);
  // The draft found on the server when the deck opened, until it is answered or replaced.
  const [serverDraft, setServerDraft] = useState<RecoveredDraft | null>(null);
  const [draftCheck, setDraftCheck] = useState<"pending" | "done" | "failed">("pending");
  // Whether the server holds a draft now, so it can be removed once there is nothing left to keep.
  const [draftStored, setDraftStored] = useState(false);
  const [sendingDraft, setSendingDraft] = useState(false);
  const [lastTry, setLastTry] = useState<LastTry | null>(null);
  const recovered = newestDraft(localDraft, autosave && serverDraft && signature(serverDraft.lines) !== signature(baseLines) ? serverDraft : null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [animateView, setAnimateView] = useState(false);
  const [group, setGroup] = useState<GroupMode>("type");
  const [sort, setSort] = useState<SortMode>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [view, setView] = useState<ViewMode>("list");
  const [cardSize, setCardSize] = useState(SIZE_DEFAULT);
  const [timelineOpen, setTimelineOpen] = useState(true);
  // Phones fold the group, sort and collection controls away; the board itself comes first.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [visibility, setVisibility] = useState<Visibility>(deck.visibility);
  const [publicHistory, setPublicHistory] = useState(deck.publicHistory);
  const [declaredBracket, setDeclaredBracket] = useState<number | null>(deck.declaredBracket ?? null);
  async function declareBracket(value: number) {
    const before = declaredBracket;
    setDeclaredBracket(value || null);
    try {
      await api(`/api/decks/${deck.id}`, { method: "PATCH", body: { declaredBracket: value } });
      setToast(value ? `You call it ${value === 5 ? "cEDH" : `bracket ${value}`}` : "Your bracket is cleared");
    } catch (err) {
      setDeclaredBracket(before);
      setToast(err instanceof ApiError ? err.message : "Could not save your bracket.");
    }
  }
  const [publishedVersion, setPublishedVersion] = useState<number | null>(deck.publishedVersion);
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [branchesOpen, setBranchesOpen] = useState(false);
  // The small menu opened from a branch name on the timeline. What it showed last is kept while it animates away.
  const [branchMenu, setBranchMenu] = useState<{ branchId: string; anchor: HTMLElement } | null>(null);
  const lastBranchMenu = useRef<{ branchId: string; anchor: HTMLElement } | null>(null);
  if (branchMenu) lastBranchMenu.current = branchMenu;
  const [mergeBranch, setMergeBranch] = useState<Branch | null>(null);
  const [mergeInto, setMergeInto] = useState<Branch | null>(null);
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const proxies = useProxies(deck.id);
  const { assistant } = useFeatures();
  // Variants (branches and merging) are an advanced choice in Account. Off, every deck keeps one simple line.
  const { variantsEnabled, tourDone, loaded: preferencesLoaded } = usePreferences();
  // The tour of this page: offered once, restartable from the versions help. Finishing or skipping it ends the offer.
  const [touring, setTouring] = useState(false);
  // The art behind the header: the card art its owner chose, or null for the commander's art.
  const [backdrop, setBackdrop] = useState<Backdrop | null>(null);
  const [backdropOpen, setBackdropOpen] = useState(false);
  useEffect(() => {
    let live = true;
    deckBackdrop(deck.id)
      .then((answer) => live && setBackdrop(answer.backdrop))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [deck.id]);
  const finishTour = useCallback(() => {
    setTouring(false);
    if (!tourDone) void savePreferences({ tourDone: true }).catch(() => {});
  }, [tourDone]);
  const [proxyCardId, setProxyCardId] = useState<string | null>(null);
  const [loreOpen, setLoreOpen] = useState(false);
  const [confirmApply, setConfirmApply] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  // Off by default: until the collection is filled in, flagging every card as missing is just noise.
  const [checkCollection, setCheckCollection] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [branching, setBranching] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [peekKey, setPeekKey] = useState<string | null>(null);
  const [printingKey, setPrintingKey] = useState<string | null>(null);
  const [tagKey, setTagKey] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [editListOpen, setEditListOpen] = useState(false);
  const [handOpen, setHandOpen] = useState(false);
  const [shoppingOpen, setShoppingOpen] = useState(false);
  const router = useRouter();
  const [comparing, setComparing] = useState(false);
  // The timeline puts its branch and zoom controls in the panel's title row.
  const [controlsSlot, setControlsSlot] = useState<HTMLElement | null>(null);
  // The dock belongs to the cards, so it stays away until the mainboard is about to come into view and stays once it has passed.
  const mainboardRef = useRef<HTMLDivElement>(null);
  const [dockShown, setDockShown] = useState(false);
  // Opening another version starts a fresh draft from it. The builder itself stays mounted, so the view, the timeline
  // and everything on screen carry on instead of resetting and flashing back to defaults.
  // A save refused because someone saved this deck first (another tab or device) can be moved onto the newest version.
  const [stale, setStale] = useState(false);
  const carryDraft = useRef<DeckCardLine[] | null>(null);
  // A server draft that started from another version is restored by opening that version with it.
  const restoring = useRef<RecoveredDraft | null>(null);

  const [shownVersion, setShownVersion] = useState(versionNumber);
  if (shownVersion !== versionNumber) {
    setShownVersion(versionNumber);
    const restored = restoring.current?.baseVersion === versionNumber ? restoring.current : null;
    restoring.current = null;
    // Moving to the newest version after a clash, or restoring a draft, keeps the edits; any other move starts from the version opened.
    setLines(restored?.lines ?? carryDraft.current ?? baseLines);
    carryDraft.current = null;
    // This device may hold later edits to that version than the draft just restored; anything else it has is the same edits.
    const kept = keptHere(versionNumber, baseLines);
    setLocalDraft(restored && kept && (kept.savedAt <= restored.savedAt || signature(kept.lines) === signature(restored.lines)) ? null : kept);
    if (restored) setServerDraft(null);
    setNote("");
    setBranching(false);
    setBranchName("");
    setConfirmApply(false);
    setPendingVersion(null);
    setSelectedKey(null);
    setMenu(null);
    setPeekKey(null);
    setPrintingKey(null);
    setTagKey(null);
    setHistoryKey(null);
    setComparing(false);
    setError(null);
    setSessionEnded(false);
    setVisibility(deck.visibility);
    setPublishedVersion(deck.publishedVersion);
  }
  useEffect(() => {
    const element = mainboardRef.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setDockShown(entry.isIntersecting || entry.boundingClientRect.top < 0), { rootMargin: "0px 0px -50% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // On a new or nearly empty deck the dock's search is the main thing to do, so it is there from the start instead of
  // waiting for a mainboard that has nothing in it yet to scroll into view.
  const dockVisible = dockShown || lines.filter((line) => line.board === "commander" || line.board === "main").length < 15;
  const [toast, setToast] = useState<string | null>(null);
  // A deleted version can be brought back for a few seconds right here, and for 30 days on the server.
  // The version shown in the undo pill, kept while the pill animates away.
  const undoShown = useRef(0);
  if (undoDelete !== null) undoShown.current = undoDelete;

  // Remember the chosen view and whether the timeline is open.
  useEffect(() => {
    try {
      const storedView = localStorage.getItem(VIEW_KEY);
      if (storedView === "list" || storedView === "stacks" || storedView === "gallery") setView(storedView);
      const storedGroup = localStorage.getItem(GROUP_KEY);
      if (GROUP_MODES.some(([mode]) => mode === storedGroup)) setGroup(storedGroup as GroupMode);
      const storedSort = localStorage.getItem(SORT_KEY);
      if (SORT_MODES.some(([mode]) => mode === storedSort)) setSort(storedSort as SortMode);
      if (localStorage.getItem(SORT_DIR_KEY) === "desc") setSortDirection("desc");
      const storedSize = Number(localStorage.getItem(SIZE_KEY));
      if (Number.isFinite(storedSize) && storedSize >= SIZE_MIN && storedSize <= SIZE_MAX) setCardSize(storedSize);
      if (localStorage.getItem(TIMELINE_KEY) === "closed") setTimelineOpen(false);
      if (localStorage.getItem(COLLECTION_KEY) === "on") setCheckCollection(true);
    } catch {
      // Storage blocked: defaults apply.
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (undoDelete === null) return;
    const timer = setTimeout(() => setUndoDelete(null), 12000);
    return () => clearTimeout(timer);
  }, [undoDelete]);

  async function undoDeleteVersion(number: number) {
    setUndoDelete(null);
    try {
      await api(`/api/decks/${deck.id}/versions/${number}/undo-delete`, { method: "POST" });
      setToast(`Brought back v${number}`);
      onSelectVersion(number);
    } catch (err) {
      setToast(err instanceof ApiError ? err.message : "Could not bring that version back.");
    }
  }

  const withOwned = useMemo(() => lines.map((line) => ({ ...line, owned: ownedCopies(line, owned) })), [lines, owned]);
  const baseWithOwned = useMemo(
    () => baseLines.map((line) => ({ ...line, owned: ownedCopies(line, owned) })),
    [baseLines, owned],
  );

  const stats = useMemo(() => computeStats(withOwned), [withOwned]);
  const legality = useMemo(() => checkLegality(withOwned), [withOwned]);
  const savedStats = useMemo(() => (version ? computeStats(baseWithOwned) : null), [version, baseWithOwned]);

  const baseKeys = useMemo(() => new Set(baseLines.map(lineKey)), [baseLines]);
  const currentKeys = useMemo(() => new Set(lines.map(lineKey)), [lines]);
  const newKeys = useMemo(() => new Set(lines.filter((line) => !baseKeys.has(lineKey(line))).map(lineKey)), [lines, baseKeys]);
  const removed = useMemo(() => baseWithOwned.filter((line) => !currentKeys.has(lineKey(line))), [baseWithOwned, currentKeys]);
  const tagSuggestions = useMemo(() => allTags(lines), [lines]);

  const contents = signature(lines);
  const dirty = contents !== signature(baseLines);
  const draftKey = `${versionNumber}/${contents}`;

  // Press P with the pointer over a card to change its printing. The pointer position is tracked so the
  // card under it is found when the key goes down, whichever view is showing.
  useEffect(() => {
    let x = -1;
    let y = -1;
    const track = (event: PointerEvent) => {
      x = event.clientX;
      y = event.clientY;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "p" || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      // Leave it alone while a dialog or the card menu is open.
      if (document.querySelector("dialog[open], [role=menu]")) return;
      if (x < 0) return;
      const card = document.elementsFromPoint(x, y).find((element) => element.closest("[data-line-key]"))?.closest<HTMLElement>("[data-line-key]");
      const key = card?.dataset.lineKey;
      if (!key) return;
      event.preventDefault();
      setPrintingKey(key);
    };
    window.addEventListener("pointermove", track, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", track);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // Keep the edits on this device a moment after each change, so a refresh or an ended session loses nothing.
  // While a recovered draft is waiting for an answer it is left alone.
  // Every change to the draft goes on a short history, so Edit list, Import replace, Remove or Discard can be undone
  // (Ctrl or Cmd+Z, or Undo in the dock). Opening another version starts a new history.
  const history = useRef<DeckCardLine[][]>([]);
  const previousLines = useRef(lines);
  const undoing = useRef(false);
  const [canUndo, setCanUndo] = useState(false);
  useEffect(() => {
    if (undoing.current) {
      undoing.current = false;
    } else if (previousLines.current !== lines) {
      history.current = [...history.current.slice(-(UNDO_STEPS - 1)), previousLines.current];
      setCanUndo(true);
    }
    previousLines.current = lines;
  }, [lines]);
  useEffect(() => {
    history.current = [];
    setCanUndo(false);
  }, [versionNumber]);
  const undo = useCallback(() => {
    const last = history.current.pop();
    if (!last) return;
    undoing.current = true;
    setLines(last);
    setCanUndo(history.current.length > 0);
    setToast("Undone");
  }, []);

  // The pending save, so leaving the page can write it at once instead of losing the last 600 ms of edits.
  const pendingDraft = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (recovered) return;
    if (!dirty) {
      pendingDraft.current = null;
      clearDraft(deck.id, versionNumber);
      return;
    }
    const write = () => {
      pendingDraft.current = null;
      saveDraft(deck.id, versionNumber, signature(baseLines), lines);
    };
    pendingDraft.current = write;
    const timer = setTimeout(write, 600);
    return () => clearTimeout(timer);
  }, [lines, dirty, recovered, deck.id, versionNumber, baseLines]);

  // A phone switching apps, a closed tab or a discarded background tab never waits for the timer, and does not
  // always fire beforeunload either: write the pending draft the moment the page is hidden.
  useEffect(() => {
    const flush = () => pendingDraft.current?.();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Leaving the page with unsaved edits would lose them, so let the browser ask first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const hasCommander = lines.some((line) => line.board === "commander");

  // Saving from anything but the newest version of a line has to start a new branch.
  const viewingOlder = version !== null && !version.head;
  // The note row holds Save. The dock repeats Save only while that row is off screen, so one Save shows at a time.
  const [draftRow, setDraftRow] = useState<HTMLDivElement | null>(null);
  const [draftRowSeen, setDraftRowSeen] = useState(false);
  useEffect(() => {
    if (!draftRow) {
      setDraftRowSeen(false);
      return;
    }
    const watch = new IntersectionObserver(([entry]) => setDraftRowSeen(entry.isIntersecting), { threshold: 0.6 });
    watch.observe(draftRow);
    return () => watch.disconnect();
  }, [draftRow]);
  // With variants on, a save from an older version starts a new variant. With them off it goes on top of the line as the
  // newest version, so the history stays one straight line and nothing is lost.
  const needsBranch = variantsEnabled && (viewingOlder || branching);
  const lineHead = timeline.branches.find((b) => b.id === version?.branchId)?.versions.at(-1)?.versionNumber ?? null;
  const onTopOfOlder = viewingOlder && !needsBranch;
  // Only a real edit, or a branch asked for, shows the save controls. Just looking at an older version does not.
  const showDraft = dirty || branching;
  const canSave = lines.length > 0 && !saving && (needsBranch ? branchName.trim() !== "" : dirty);

  // The deck itself: the commander and the mainboard. The other boards sit in their own module below.
  const visible = withOwned.filter((line) => line.board === "main" || line.board === "commander");
  const groups = groupLines(visible, group, sort, sortDirection);
  const mainCount = visible.reduce((sum, line) => sum + line.quantity, 0);
  const sideBoards: SideBoard[] = (
    [
      ["maybe", "Maybeboard", "Nothing here yet. Cards you might play go here."],
      ["considering", "Considering", "Nothing here yet. Cards you are weighing up go here."],
      ["tokens", "Tokens", "No tokens yet. Search for the tokens this deck makes."],
    ] as const
  ).map(([board, title, hint]) => {
    const boardLines = withOwned.filter((line) => line.board === board);
    return { board, title, hint, count: boardLines.reduce((sum, line) => sum + line.quantity, 0), groups: flatGroup(boardLines, sort, sortDirection) };
  });
  const lineByKey = (key: string | null) => withOwned.find((line) => lineKey(line) === key) ?? null;
  const selected = lineByKey(selectedKey) ?? withOwned.find((line) => line.board === "commander") ?? null;

  const versionSummary = timeline.branches.flatMap((branch) => branch.versions).find((v) => v.versionNumber === version?.versionNumber);

  function chooseGroup(next: GroupMode) {
    setGroup(next);
    remember(GROUP_KEY, next);
  }

  function chooseSort(next: SortMode) {
    setSort(next);
    remember(SORT_KEY, next);
  }

  function flipSortDirection() {
    const next: SortDirection = sortDirection === "asc" ? "desc" : "asc";
    setSortDirection(next);
    remember(SORT_DIR_KEY, next);
  }

  function chooseSize(next: number) {
    setCardSize(next);
    remember(SIZE_KEY, String(next));
  }

  function chooseView(next: ViewMode) {
    // Only a switch the person makes plays the entrance, not the page loading with its saved view.
    setAnimateView(true);
    setView(next);
    remember(VIEW_KEY, next);
  }

  function toggleCollectionCheck() {
    setCheckCollection((on) => {
      remember(COLLECTION_KEY, on ? "off" : "on");
      return !on;
    });
  }

  function toggleAutosave() {
    const next = !autosave;
    setAutosave(next);
    remember(AUTOSAVE_KEY, next ? "on" : "off");
  }

  /** Opens another version, asking first when that would throw away unsaved edits. */
  function selectVersion(versionNumber: number) {
    if (versionNumber === version?.versionNumber) return;
    if (dirty) setPendingVersion(versionNumber);
    else onSelectVersion(versionNumber);
  }

  async function publishVersion(versionNumber: number) {
    try {
      const changed = await api<DeckDetail>(`/api/decks/${deck.id}/visibility`, { method: "PUT", body: { visibility: "public", versionNumber } });
      setVisibility(changed.visibility);
      setPublishedVersion(changed.publishedVersion);
      setToast(`Version ${versionNumber} is public`);
    } catch (err) {
      setToast(err instanceof ApiError ? err.message : "Could not publish that version.");
    }
  }

  function toggleTimeline() {
    setTimelineOpen((open) => {
      remember(TIMELINE_KEY, open ? "closed" : "open");
      return !open;
    });
  }

  /** After a branch was renamed or deleted from either menu. */
  function branchesChanged(next: Timeline, deletedId: string | null) {
    if (deletedId !== null && deletedId === version?.branchId) {
      // The open version went with its branch: move to the end of the first line.
      setBranchesOpen(false);
      const first = next.branches.find((branch) => branch.main) ?? next.branches[0];
      const tip = first?.versions[first.versions.length - 1];
      if (tip) onSelectVersion(tip.versionNumber);
    } else {
      onReload();
    }
    setToast(deletedId !== null ? "Variant deleted" : "Variant renamed");
  }

  function startMerge(branch: Branch, into?: Branch) {
    setBranchMenu(null);
    setMergeBranch(branch);
    setMergeInto(into ?? null);
  }

  // ---- editing ----

  function addCard(card: Card, board: Board = "main") {
    const target: Board = board;
    setLines((previous) => {
      const index = previous.findIndex((line) => line.cardId === card.id && line.board === target && entryOf(line) === 1);
      if (index === -1) return [...previous, lineFromCard(card, target)];
      return previous.map((line, i) => (i === index ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + 1) } : line));
    });
  }

  function setCommander(card: Card) {
    setLines((previous) => [
      ...previous.filter((line) => line.board !== "commander" && line.cardId !== card.id),
      lineFromCard(card, "commander"),
    ]);
  }

  const changeQuantity = useCallback((target: DeckCardLine, delta: number) => {
    setLines((previous) =>
      previous.flatMap((line) => {
        if (lineKey(line) !== lineKey(target)) return [line];
        const quantity = Math.min(MAX_QUANTITY, line.quantity + delta);
        return quantity <= 0 ? [] : [{ ...line, quantity }];
      }),
    );
  }, []);

  const removeLine = useCallback((target: DeckCardLine) => {
    setLines((previous) => previous.filter((line) => lineKey(line) !== lineKey(target)));
  }, []);

  const moveLine = useCallback((target: DeckCardLine, board: Board) => {
    setLines((previous) => {
      const rest = previous.filter((line) => lineKey(line) !== lineKey(target));
      const index = rest.findIndex((line) => lineKey(line) === lineKey({ ...target, board }));
      if (index === -1) return [...rest, { ...target, board }];
      return rest.map((line, i) =>
        i === index ? { ...line, quantity: Math.min(MAX_QUANTITY, line.quantity + target.quantity) } : line,
      );
    });
  }, []);

  /**
   * Adds one more copy of the card as an entry of its own, with the same art to start with, and opens the art to choose.
   * A commander's new entry goes on the main board, since the commander board holds one copy of each.
   */
  function addSeparateCopy(target: DeckCardLine) {
    const copy = nextEntry(lines, target.cardId);
    if (copy > MAX_QUANTITY) {
      setToast(`${target.name} already has ${MAX_QUANTITY} entries.`);
      return;
    }
    const entry: DeckCardLine = { ...target, board: target.board === "commander" ? "main" : target.board, quantity: 1, tags: [], copy };
    setLines((previous) => [...previous, entry]);
    setSelectedKey(lineKey(entry));
    setPrintingKey(lineKey(entry));
    setToast(`Added ${entryName(entry.name, copy)}. Choose its art.`);
  }

  /** Puts one copy of the card on the commander board. A commander already there goes back to the main board. */
  const makeCommander = useCallback((target: DeckCardLine) => {
    setLines((previous) => {
      const rest = takeOne(previous, target).flatMap((line) => (line.board === "commander" ? [{ ...line, board: "main" as Board }] : [line]));
      return [...mergeAll(rest), { ...target, board: "commander", quantity: 1 }];
    });
  }, []);

  /** A partner is the commander's second slot too. A second partner already there goes back to the main board. */
  const makePartner = useCallback((target: DeckCardLine) => {
    setLines((previous) => {
      if (!previous.some((line) => line.board === "commander")) {
        setToast("Choose a commander first, then set the partner.");
        return previous;
      }
      let rest = takeOne(previous, target);
      const commanders = rest.filter((line) => line.board === "commander");
      if (commanders.length >= 2) {
        const demoted = lineKey(commanders[commanders.length - 1]);
        rest = rest.map((line) => (lineKey(line) === demoted ? { ...line, board: "main" as Board } : line));
      }
      return [...mergeAll(rest), { ...target, board: "commander", quantity: 1 }];
    });
  }, []);

  /** A background is the commander's second slot. It needs a commander to go with. */
  const makeBackground = useCallback((target: DeckCardLine) => {
    setLines((previous) => {
      if (!previous.some((line) => line.board === "commander")) {
        setToast("Choose a commander first, then set the background.");
        return previous;
      }
      const rest = takeOne(previous, target).flatMap((line) =>
        line.board === "commander" && line.typeLine.includes("Background") ? [{ ...line, board: "main" as Board }] : [line],
      );
      return [...mergeAll(rest), { ...target, board: "commander", quantity: 1 }];
    });
  }, []);

  function setTags(target: DeckCardLine, tags: string[]) {
    setLines((previous) => previous.map((line) => (lineKey(line) === lineKey(target) ? { ...line, tags } : line)));
  }

  /** Pins the player's own art. It shows on the card now, and the saved version remembers it. */
  function chooseCustom(target: DeckCardLine, art: CustomPrinting) {
    const url = customArtUrl(art.id);
    setLines((previous) =>
      previous.map((line) =>
        lineKey(line) === lineKey(target)
          ? { ...line, customPrintingId: art.id, setCode: "custom", setName: art.label, collectorNumber: "", artist: "Custom art", imageSmall: url, imageNormal: url, imageArtCrop: url }
          : line,
      ),
    );
    setPrintingKey(null);
  }

  function choosePrinting(target: DeckCardLine, printing: Printing) {
    setLines((previous) =>
      previous.map((line) =>
        lineKey(line) === lineKey(target)
          ? {
              ...line,
              printingId: printing.scryfallId,
              customPrintingId: null,
              setCode: printing.setCode,
              setName: printing.setName,
              collectorNumber: printing.collectorNumber,
              rarity: printing.rarity || line.rarity,
              artist: printing.artist || line.artist,
              imageSmall: printing.imageSmall || line.imageSmall,
              imageNormal: printing.imageNormal || line.imageNormal,
              imageArtCrop: printing.imageArtCrop || line.imageArtCrop,
              priceUsd: printing.priceUsd,
            }
          : line,
      ),
    );
    setPrintingKey(null);
  }

  function importCards(cards: ImportedCard[], replace: boolean, message?: string) {
    // Cards that were already in the deck keep the art that was chosen for them, whichever way the list is added.
    const { lines: asked, inherited } = inheritArt(
      lines,
      cards.map(({ card, quantity, board }) => lineFromCard(card, board, quantity)),
    );
    // Replacing the deck from a list keeps the tags a card already had on the same board, since a list has no way to say them.
    const tagsBefore = new Map(lines.map((line) => [lineKey(line), line.tags]));
    const incoming = replace ? asked.map((line) => (tagsBefore.has(lineKey(line)) ? { ...line, tags: tagsBefore.get(lineKey(line)) ?? [] } : line)) : asked;
    setLines((previous) => {
      const base = replace ? [] : previous;
      let next = base;
      for (const line of incoming) {
        if (line.board === "commander") {
          next = [...next.filter((existing) => existing.board !== "commander" && existing.cardId !== line.cardId), line];
          continue;
        }
        const index = next.findIndex((existing) => lineKey(existing) === lineKey(line));
        next =
          index === -1
            ? [...next, line]
            : next.map((existing, i) =>
                i === index ? { ...existing, quantity: Math.min(MAX_QUANTITY, existing.quantity + line.quantity) } : existing,
              );
      }
      return next;
    });
    setToast(`${message ?? "Imported"} ${incoming.reduce((sum, line) => sum + line.quantity, 0)} cards${inherited > 0 ? `, ${inherited} kept their chosen art` : ""}`);
  }

  /** The cards of the draft as the server wants them. */
  const cardsPayload = () =>
    lines.map((line) => ({
      cardId: line.cardId,
      quantity: line.quantity,
      board: line.board,
      printingId: line.customPrintingId ? null : line.printingId,
      customPrintingId: line.customPrintingId,
      tags: line.tags,
      copy: entryOf(line),
    }));

  // Saving over a version only works when nothing grew from it. The public version needs a second look.
  const applyCheck = version ? canApplyInPlace(timeline, version.versionNumber) : { ok: false, reason: null };
  const versionIsPublic = version !== null && visibility === "public" && publishedVersion === version.versionNumber;

  /** Shows why a save failed. When the session ended, the edits are kept here and signing in brings the person back to them. */
  function failed(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.status === 401) {
      saveDraft(deck.id, versionNumber, signature(baseLines), lines);
      setSessionEnded(true);
      setError("Your session ended, so nothing was saved. Your changes are kept on this device.");
      return;
    }
    setSessionEnded(false);
    // Only the two saves report through here, so a conflict always means the version moved on under this draft.
    setStale(err instanceof ApiError && err.status === 409);
    setError(err instanceof ApiError ? err.message : fallback);
  }

  /** Opens the newest version of this branch with the draft carried over, ready to save on top of it. */
  async function keepOnNewest() {
    try {
      const fresh = await api<Timeline>(`/api/decks/${deck.id}/timeline`);
      const branch = fresh.branches.find((b) => b.id === version?.branchId) ?? fresh.branches.find((b) => b.main);
      const head = branch?.versions.at(-1)?.versionNumber;
      if (!head) return;
      carryDraft.current = lines;
      setStale(false);
      setError(null);
      onReload();
      onSelectVersion(head);
      setToast(`Your changes are on v${head} now. Save when ready.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not open the newest version.");
    }
  }

  // Requests about the server draft go one at a time, so a removal never overtakes the draft it is meant to remove.
  const draftPath = `/api/decks/${deck.id}/draft`;
  const draftCalls = useRef<Promise<unknown>>(Promise.resolve());
  function inTurn<T>(call: () => Promise<T>): Promise<T> {
    const result = draftCalls.current.then(call);
    draftCalls.current = result.catch(() => {});
    return result;
  }

  async function readServerDraft(): Promise<RecoveredDraft | null> {
    const found = await inTurn(() => api<ServerDraft | undefined>(draftPath, { timeoutMs: PATIENT_TIMEOUT_MS }));
    return found ? { lines: found.lines, savedAt: Date.parse(found.updatedAt), baseVersion: found.baseVersion } : null;
  }

  function serverDraftRead(found: RecoveredDraft | null) {
    setServerDraft(found);
    setDraftStored(found !== null);
    setDraftCheck("done");
  }

  // Asked once a visit, and not at all while autosave is off.
  useEffect(() => {
    if (!autosave || draftCheck !== "pending") return;
    let live = true;
    readServerDraft()
      .then((found) => live && serverDraftRead(found))
      .catch(() => live && setDraftCheck("failed"));
    return () => {
      live = false;
    };
  }, [autosave, draftCheck]);

  /** Keeps the edits on the server. The versions stay as they are. */
  async function sendDraft() {
    const key = draftKey;
    const body = { baseVersion: version?.versionNumber ?? null, lines: cardsPayload() };
    setSendingDraft(true);
    try {
      if (draftCheck === "failed") {
        // Never replace a draft nobody has seen: when there is one, it is offered first.
        const found = await readServerDraft();
        serverDraftRead(found);
        if (found && signature(found.lines) !== signature(baseLines)) return;
      }
      await inTurn(() => api(draftPath, { method: "PUT", body, timeoutMs: PATIENT_TIMEOUT_MS }));
      setServerDraft(null);
      setDraftStored(true);
      setLastTry({ key, outcome: "sent" });
    } catch {
      setLastTry({ key, outcome: "failed" });
    } finally {
      setSendingDraft(false);
    }
  }

  /** Removes the server draft. If that fails it is offered once more on the next visit, unless a later one replaces it. */
  async function dropServerDraft() {
    if (!autosave) return;
    setServerDraft(null);
    setDraftStored(false);
    try {
      await inTurn(() => api(draftPath, { method: "DELETE", timeoutMs: PATIENT_TIMEOUT_MS }));
      // One that was still on its way when this was asked for has gone too.
      setDraftStored(false);
    } catch {
      // Offered again next time.
    }
  }

  /** After a save by hand the edits are in a version. A draft from an earlier visit still waiting for an answer stays. */
  function savedByHand() {
    setLastTry({ key: draftKey, outcome: "saved" });
    if (!recovered) void dropServerDraft();
  }

  function restoreRecovered(draft: RecoveredDraft) {
    const elsewhere = draft.baseVersion !== null && draft.baseVersion !== version?.versionNumber;
    if (elsewhere && timeline.branches.some((branch) => branch.versions.some((v) => v.versionNumber === draft.baseVersion))) {
      // It stays on offer until its version is open, so nothing is lost if that fails.
      restoring.current = draft;
      onSelectVersion(draft.baseVersion as number);
      return;
    }
    setLines(draft.lines);
    setLocalDraft(null);
    setServerDraft(null);
  }

  function discardRecovered(draft: RecoveredDraft) {
    clearDraft(deck.id, versionNumber);
    if (draft.baseVersion !== null) clearDraft(deck.id, draft.baseVersion);
    setLocalDraft(null);
    if (draftStored) void dropServerDraft();
  }

  /** Saves the draft over the open version. It keeps its number and place, and no new version appears. */
  async function applyChanges() {
    if (!version) return;
    setSaving(true);
    setError(null);
    setConfirmApply(false);
    try {
      await api<VersionDetail>(`/api/decks/${deck.id}/versions/${version.versionNumber}`, {
        method: "PUT",
        body: { cards: cardsPayload(), note: note.trim() || undefined },
      });
      savedByHand();
      setNote("");
      setToast(`Changes applied to v${version.versionNumber}`);
      onReload();
    } catch (err) {
      failed(err, "Could not apply the changes.");
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const saved = await api<VersionDetail>(`/api/decks/${deck.id}/versions`, {
        method: "POST",
        body: {
          note: note.trim() || (onTopOfOlder && version ? `Based on v${version.versionNumber}` : ""),
          cards: cardsPayload(),
          fromVersion: onTopOfOlder ? (lineHead ?? version?.versionNumber) : version?.versionNumber,
          branchName: needsBranch ? branchName.trim() : undefined,
        },
      });
      clearDraft(deck.id, versionNumber);
      savedByHand();
      onSaved(saved.versionNumber);
    } catch (err) {
      failed(err, "Could not save the version.");
    } finally {
      setSaving(false);
    }
  }

  const inDeck = useMemo(() => new Set(lines.map((line) => line.cardId)), [lines]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const viewProps = {
    groups,
    selectedKey,
    newKeys,
    onSelect: (line: DeckCardLine, via?: "hover" | "click") => {
      setSelectedKey(lineKey(line));
      // Without the side preview (below lg), clicking a card opens it in the peek sheet instead.
      // On a touch screen too, whatever its width: there the sheet is the way to the card's menu (see CardPeek).
      if (via === "click" && window.matchMedia("(max-width: 1023px), (pointer: coarse)").matches) setPeekKey(lineKey(line));
    },
    onMenu: (line: DeckCardLine, x: number, y: number) => setMenu({ line, x, y }),
    onQuantity: changeQuantity,
    checkCollection,
    cardSize,
    // The other roles of a card show as small badges while the list is grouped by role, where they tell what else it does.
    showRoles: group === "role",
  };

  // [ and ] step to the previous and next saved version, and Shift+P opens the proxy prompt for the
  // selected card, unless you are typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement | null)?.closest("input, textarea, select, dialog, [contenteditable=true]")) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z") {
        if (history.current.length === 0) return;
        event.preventDefault();
        undo();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "[" || event.key === "]") {
        const numbers = timeline.branches.flatMap((branch) => branch.versions.map((v) => v.versionNumber)).sort((a, b) => a - b);
        const at = numbers.indexOf(version?.versionNumber ?? -1);
        const next = at < 0 ? undefined : numbers[at + (event.key === "]" ? 1 : -1)];
        if (next === undefined) return;
        event.preventDefault();
        selectVersion(next);
      } else if (assistant && event.shiftKey && event.key.toLowerCase() === "p" && selected) {
        event.preventDefault();
        setProxyCardId(proxyKey(selected.cardId, selected.copy));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** The note, the new branch's name and Discard, under the timeline. They appear only while there is something to save. */
  function renderFields() {
    return (
      <div ref={setDraftRow} className="flex w-full flex-wrap items-center gap-2.5">
        <label className="sr-only" htmlFor="version-note">
          Version note
        </label>
        <input
          id="version-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={200}
          placeholder="Note (optional)"
          className={`${field} w-full sm:w-64`}
        />
        {needsBranch && (
          <>
            <label className="sr-only" htmlFor="branch-name">
              Variant name
            </label>
            <input
              id="branch-name"
              value={branchName}
              onChange={(event) => setBranchName(event.target.value)}
              maxLength={40}
              placeholder="Name the variant"
              className={`${field} w-full border-accent-text sm:w-52`}
            />
          </>
        )}
        {/* The one Save: beside the note it belongs to. It adds a version; replacing the open one is under More. */}
        <button type="button" disabled={!canSave} onClick={save} className={btn.primary}>
          {saveNewLabel}
        </button>
        {/* With variants on and changes made, starting a variant is a choice about this save, so it sits next to it. From
            an older version every save starts one, and before any change the switch is Try a variant in the row below. */}
        {variantsEnabled && dirty && version !== null && !viewingOlder && (
          <button type="button" aria-pressed={branching} disabled={saving} onClick={() => setBranching((value) => !value)} className={btn.quiet}>
            {branching ? `Keep on ${lineName(timeline.branches.find((b) => b.id === version.branchId)?.name)}` : "Save as a variant"}
          </button>
        )}
        {dirty ? (
          <button type="button" disabled={saving} onClick={() => setLines(baseLines)} className={btn.quiet}>
            Discard
          </button>
        ) : (
          branching && (
            <button type="button" onClick={() => setBranching(false)} className={btn.quiet}>
              Cancel
            </button>
          )
        )}
      </div>
    );
  }

  const canApply = version !== null && dirty && !saving && applyCheck.ok && lines.length > 0;
  const saveNewLabel = saving ? "Saving" : needsBranch ? "Save as new variant" : version === null ? "Save first version" : onTopOfOlder ? "Save as newest version" : "Save new version";
  const applyHint = !version ? undefined : !dirty ? "Nothing changed yet" : applyCheck.ok ? `Save these changes over version ${version.versionNumber}, without adding a version` : (applyCheck.reason ?? undefined);

  const autosaveStep = autosaveDecision({
    enabled: autosave,
    dirty,
    saving: saving || sendingDraft,
    checking: draftCheck === "pending",
    recovered: recovered !== null,
    key: draftKey,
    last: lastTry,
  });
  // Each edit restarts the wait, so the draft goes once the person pauses.
  useEffect(() => {
    if (autosaveStep.action !== "send") return;
    const timer = setTimeout(() => void sendDraft(), AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [autosaveStep.action, lines, baseLines]);
  // Discarded, undone or already in a version: with no edits left, the server has nothing to keep.
  const draftIsStale = autosave && draftStored && !dirty && !recovered && !saving && !sendingDraft;
  useEffect(() => {
    if (draftIsStale) void dropServerDraft();
  }, [draftIsStale]);
  const autosaveNote = sendingDraft
    ? "Saving draft"
    : autosaveStep.action === "blocked"
      ? `Draft not saved. ${autosaveStep.reason}`
      : dirty && lastTry?.key === draftKey && lastTry.outcome === "sent"
        ? "Draft saved"
        : "";

  const onApply = () => (versionIsPublic ? setConfirmApply(true) : void applyChanges());
  /** Opens the comparison of the open version with another, older first. */
  const compareWith = (n: number) => router.push(`/decks/${deck.id}/diff?from=${Math.min(n, version?.versionNumber ?? n)}&to=${Math.max(n, version?.versionNumber ?? n)}`);

  /** The cards of some groups, drawn the way the deck is being viewed. Switching the view plays a short entrance for the new one. */
  function renderCards(boardGroups: typeof groups, hideGroupHeaders = false) {
    const props = { ...viewProps, groups: boardGroups, hideGroupHeaders };
    return (
      <div key={view} className={animateView ? "view-enter" : undefined}>
        {view === "list" && <CardList {...props} />}
        {view === "stacks" && <CardStacks {...props} />}
        {view === "gallery" && <CardGallery {...props} />}
      </div>
    );
  }

  /** Save for the floating bar, while the note row that also holds it is scrolled out of sight. */
  function renderSaveButtons() {
    return (
      <button type="button" disabled={!canSave} onClick={save} className={btn.primary}>
        {saveNewLabel}
      </button>
    );
  }

  const identity = lines.find((line) => line.board === "commander")?.colorIdentity ?? "";
  return (
    <div className="relative pb-28" style={{ ["--atm" as string]: atmosphereAccent(identity) }}>
      <PageAtmosphere identity={identity} />
      <div className="relative">
        <HeaderAtmosphere identity={identity} />
        {/* The owner's chosen art, or the commander's, faded into the page behind the header. */}
        <DeckBackdrop url={backdrop?.artUrl ?? baseLines.find((line) => line.board === "commander")?.imageArtCrop ?? null} />
      {/* Header. Above the Versions panel (z-10), which comes later on the page, so the Legal popover is drawn over it. */}
      <div className="relative z-20 flex flex-wrap items-end justify-between gap-x-10 gap-y-6 pt-10 pb-3">
        <div className="min-w-0">
          <div className="mb-3.5 flex flex-wrap items-center gap-2">
            {dirty ? (
              <span className="inline-flex items-center rounded-full border border-add-line bg-add-bg px-3 py-1 text-[13px] text-add-text">Unsaved changes</span>
            ) : (
              <span className="glass inline-flex items-center rounded-full px-3.5 py-1.5 text-[13px] text-ink">{version ? `Version ${version.versionNumber}` : "No cards yet"}</span>
            )}
            {autosave && (
              <span role="status" className="text-[13px] text-muted empty:hidden">
                {autosaveNote}
              </span>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={autosave}
              onClick={toggleAutosave}
              title="Keeps your unsaved changes as a draft in your account a few seconds after each edit. Versions change only when you save"
              className="flex min-h-9 items-center gap-3 text-[13px] [@media(pointer:coarse)]:min-h-11"
            >
              <span
                aria-hidden="true"
                className={`relative h-6 w-11 rounded-full border transition-colors ${autosave ? "border-accent-text bg-accent" : "border-line bg-surface"}`}
              >
                <span className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-ink transition-all ${autosave ? "left-5.5" : "left-0.5"}`} />
              </span>
              Autosave
            </button>
            {!hasCommander && lines.length > 0 && <span className={tag}>No commander chosen</span>}
            <span aria-hidden="true" className="mx-1 hidden h-5 w-px bg-line sm:block" />
            <button
              type="button"
              data-tour="share"
              onClick={() => setVisibilityOpen(true)}
              aria-label={visibility === "public" ? `Public, showing version ${publishedVersion}. Change visibility` : "Private. Change visibility"}
              className={`glass inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium [@media(pointer:coarse)]:min-h-11 ${visibility === "public" ? "text-accent-text" : ""}`}
            >
              {visibility === "public" ? <GlobeSimple size={15} aria-hidden /> : <LockSimple size={15} aria-hidden />}
              {visibility === "public" ? `Public, v${publishedVersion}` : "Private"}
            </button>
            <label className="glass inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium [@media(pointer:coarse)]:min-h-11">
              <span className="sr-only">The bracket you call this deck, for the table</span>
              <select
                value={declaredBracket ?? 0}
                onChange={(event) => void declareBracket(Number(event.target.value))}
                title="The bracket you call this deck. Shown on its public page next to the worked-out one."
                className="self-stretch bg-transparent text-[13px] font-medium focus:outline-none"
              >
                <option value={0}>Your bracket: not set</option>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>{`Your bracket: ${n}`}</option>
                ))}
                <option value={5}>Your bracket: cEDH</option>
              </select>
            </label>
            <button
              type="button"
              onClick={() => setDescriptionOpen(true)}
              className="glass inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium [@media(pointer:coarse)]:min-h-11"
            >
              <PencilSimpleLine size={15} aria-hidden />
              {deck.description ? "Edit description" : "Add description"}
            </button>
            <button
              type="button"
              onClick={() => setBackdropOpen(true)}
              className="glass inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium [@media(pointer:coarse)]:min-h-11"
            >
              <ImageSquare size={15} aria-hidden />
              Backdrop
            </button>
          </div>
          {/* The title sits over the commander art; a halo in the page colour keeps it readable whatever the art. */}
          <h1
            className="font-display text-[clamp(56px,8vw,128px)] leading-[0.92]"
            style={{ textShadow: "0 0 2px var(--bg), 0 0 8px var(--bg), 0 0 20px var(--bg), 0 0 36px var(--bg)" }}
          >
            <DisplayName name={deck.name} />
          </h1>
          <div className="mt-2.5 space-y-1 text-[13px] leading-snug text-muted">
            {/* The popover is placed from this row's left edge, not from the word Legal: from there it ran past the right edge of a phone. */}
            <div className="relative flex flex-wrap items-center gap-x-2">
              <span className="capitalize">{deck.format}</span>
              <span aria-hidden="true">|</span>
              <details className="group/legal inline-block">
                <summary className={`cursor-pointer list-none underline-offset-4 hover:underline ${legality.legal ? "" : "text-add-text"}`}>
                  {legality.legal ? "Legal" : `${legality.issues.length} ${legality.issues.length === 1 ? "issue" : "issues"}`}
                </summary>
                <div className="absolute left-0 z-30 mt-2 w-[min(360px,calc(100vw-2.5rem))] rounded-2xl border border-line bg-bg p-4 text-sm text-ink shadow-[0_18px_40px_rgba(0,0,0,0.45)]">
                  {legality.legal ? (
                    <p>100 cards, one commander, one copy of each card, all inside the commander&apos;s colors.</p>
                  ) : (
                    <ul className="list-disc space-y-1.5 pl-5">
                      {legality.issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-muted">Checked against the banned and not-legal-in-Commander list, as Scryfall reports it.</p>
                </div>
              </details>
              {version && (
                <>
                  <span aria-hidden="true">|</span>
                  <span>{lineName(version.branchName)}</span>
                </>
              )}
              {!hasCommander && lines.length > 0 && (
                <>
                  <span aria-hidden="true">|</span>
                  <span>No commander chosen</span>
                </>
              )}
            </div>
            <p>
              Size: {stats.totalCards} | Est. Cost: ${stats.totalPriceUsd.toFixed(2)}
            </p>
          </div>
        </div>
      </div>

      {checkCollection && owned.size === 0 && (
        <p className="mb-6 rounded-2xl border border-line bg-surface px-5 py-3.5 text-[15px] text-muted">
          Your collection is empty, so every card counts as missing.{" "}
          <Link href="/collection" className="text-accent-text underline underline-offset-4">
            Add the cards you own
          </Link>
          .
        </p>
      )}
      {error && (
        <p role="alert" className="mb-6 rounded-2xl border border-danger-line bg-danger/10 px-5 py-3.5 text-sm text-ink">
          {error}
          {sessionEnded && (
            <>
              {" "}
              <Link href={loginUrl()} className="font-medium underline underline-offset-4">
                Sign in again
              </Link>
              , then pick up where you left off.
            </>
          )}
          {stale && (
            <>
              {" "}
              <button type="button" onClick={() => void keepOnNewest()} className="font-medium underline underline-offset-4">
                Keep my changes on the newest version
              </button>
            </>
          )}
        </p>
      )}

      {recovered && (
        <div role="status" className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent-text px-5 py-3.5 text-sm">
          <p>
            You have unsaved changes{recovered.baseVersion !== null && recovered.baseVersion !== versionNumber ? ` to version ${recovered.baseVersion}` : ""} from {new Date(recovered.savedAt).toLocaleString()}, {Math.abs(recovered.lines.length - baseLines.length) === 0 ? "same number of cards" : `${recovered.lines.length} cards against ${baseLines.length} saved`}.
          </p>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => restoreRecovered(recovered)}
              className="press min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full bg-accent px-5 text-sm font-bold text-on-accent"
            >
              Restore them
            </button>
            <button
              type="button"
              onClick={() => discardRecovered(recovered)}
              className="pill min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-ink px-5 text-sm font-medium"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Version timeline, collapsible */}
      <Presence show={preferencesLoaded && !tourDone && !touring && version !== null} collapse>
        <div className="relative z-10 mb-4 flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface/60 px-5 py-3 text-[15px]">
          <span className="min-w-0 flex-1">New here? A one minute tour shows what each part of this page does.</span>
          <button type="button" onClick={() => setTouring(true)} className={btn.primary}>
            Start the tour
          </button>
          <button type="button" onClick={finishTour} className={btn.quiet}>
            No thanks
          </button>
        </div>
      </Presence>
      <section data-tour="versions" aria-labelledby="timeline-heading" className="atm-accent atm-accent-glow relative z-10 mb-10 rounded-card border border-line bg-surface/60 px-4 py-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <h2 id="timeline-heading" title="Press [ and ] to step through versions" className="text-lg font-medium">
            Versions
          </h2>
          <div ref={setControlsSlot} className="ml-auto flex min-w-0 items-center" />
          {/* Basic keeps one line of versions; Advanced adds variants. The same setting as in Account, kept on the account. */}
          <div
            role="radiogroup"
            aria-label="Timeline mode"
            data-tour="mode"
            title="Basic keeps one line of versions. Advanced adds variants: try a build beside the main deck and bring changes back."
            className="flex items-center rounded-full border border-line p-0.5 text-xs"
          >
            {([[false, "Basic"], [true, "Advanced"]] as const).map(([advanced, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={variantsEnabled === advanced}
                disabled={!preferencesLoaded}
                onClick={() => {
                  if (variantsEnabled === advanced) return;
                  if (!advanced) setBranching(false);
                  void setVariants(advanced).catch(() => setToast("Could not change the timeline mode. Try again."));
                }}
                className={`min-h-7 rounded-full px-3 font-medium transition-colors [@media(pointer:coarse)]:min-h-10 ${
                  variantsEnabled === advanced ? "bg-ink text-bg" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="-mr-3 flex items-center">
            <button
              type="button"
              aria-expanded={timelineOpen}
              aria-controls="timeline-body"
              onClick={toggleTimeline}
              className={`${btn.quiet} gap-1.5 text-sm`}
            >
              {timelineOpen ? "Hide" : "Show"}
              <CaretUp size={14} aria-hidden className={`transition-transform duration-300 motion-reduce:transition-none ${timelineOpen ? "" : "rotate-180"}`} />
            </button>
          </div>
        </div>
        <Presence show={timelineOpen} collapse id="timeline-body" className="pt-2">
          {/* The dots need width a phone does not have; there the list below stands in for them. */}
          <div className="hidden sm:block">
            <VersionTimeline timeline={timeline} current={version?.versionNumber ?? null} published={visibility === "public" ? publishedVersion : null} onSelect={selectVersion} comparing={comparing} controlsSlot={controlsSlot} deckId={deck.id} menuBranchId={branchMenu?.branchId ?? null} artUrl={baseLines.find((line) => line.board === "commander")?.imageArtCrop ?? null} variants={variantsEnabled} onBranchClick={variantsEnabled ? (branchId, anchor) => setBranchMenu((open) => (open?.branchId === branchId ? null : { branchId, anchor })) : undefined} onCompare={compareWith} />
          </div>
          {/* The newest saves with their notes, readable without hovering a dot. */}
          <RecentChanges timeline={timeline} current={version?.versionNumber ?? null} published={visibility === "public" ? publishedVersion : null} onSelect={selectVersion} comparing={comparing} onCompare={compareWith} />
        </Presence>
        <div>
          <Presence show={showDraft} collapse appear className="mt-4 border-t border-line pt-4 pb-1">
            {renderFields()}
          </Presence>
          <Presence show={timelineOpen && version !== null} collapse>
            {version && (
              <VersionActions
                deckId={deck.id}
                version={version}
                published={visibility === "public" ? publishedVersion : null}
                dirty={dirty}
                branchHead={timeline.branches.find((branch) => branch.id === version.branchId)?.versions.at(-1)?.versionNumber ?? null}
                onOpen={onSelectVersion}
                onReload={onReload}
                onPublish={(n) => void publishVersion(n)}
                onToast={setToast}
                comparing={comparing}
                onToggleCompare={() => setComparing((value) => !value)}
                versionCount={timeline.branches.reduce((sum, branch) => sum + branch.versions.length, 0)}
                onDeleted={setUndoDelete}
                canApply={canApply}
                applyHint={applyHint}
                onApply={onApply}
                branching={needsBranch}
                branchLocked={viewingOlder}
                onToggleBranch={() => setBranching((value) => !value)}
                onBranches={() => setBranchesOpen(true)}
                variants={variantsEnabled}
                hasVariants={timeline.branches.length > 1}
                onTour={() => setTouring(true)}
                onMergeIntoMain={(() => {
                  if (!variantsEnabled) return undefined;
                  const open = timeline.branches.find((branch) => branch.id === version.branchId);
                  const atHead = open?.versions.at(-1)?.versionNumber === version.versionNumber;
                  return open && !open.main && atHead ? () => startMerge(open) : undefined;
                })()}
              />
            )}
          </Presence>
        </div>
      </section>
      </div>

      {/* The mainboard heading. Search, view and display options live in the dock at the bottom of the screen. */}
      <div ref={mainboardRef} className="atm-accent flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-b border-line">
        <div className="flex flex-wrap items-baseline gap-x-4">
          <h2 className="py-2.5 text-[15px] sm:text-base">
            Mainboard <span className="text-sm text-muted">{mainCount}</span>
          </h2>
          {/* What waits outside the hundred, at a glance, with a jump to it. */}
          {sideBoards.some((board) => board.count > 0) && (
            <a href="#other-boards" className="text-[13px] text-muted hover:text-ink">
              {sideBoards
                .filter((board) => board.count > 0)
                .map((board) => `${board.title} ${board.count}`)
                .join(" · ")}
            </a>
          )}
        </div>
        <div className="-mr-3 flex flex-wrap items-center pb-1 md:pb-0">
          <button type="button" onClick={() => setAdvancedOpen(true)} className={`${btn.quiet} text-sm`}>
            Advanced search
          </button>
          <button type="button" onClick={() => setEditListOpen(true)} className={`${btn.quiet} text-sm`}>
            Edit list
          </button>
          <button type="button" onClick={() => setImportOpen(true)} className={`${btn.quiet} text-sm`}>
            Import list
          </button>
          <button type="button" onClick={() => setExportOpen(true)} disabled={lines.length === 0} className={`${btn.quiet} text-sm`}>
            Export
          </button>
          <button type="button" onClick={() => setHandOpen(true)} disabled={mainCount < 7} className={`${btn.quiet} text-sm`}>
            Sample hand
          </button>
          <button type="button" onClick={() => window.print()} disabled={lines.length === 0} className={`${btn.quiet} text-sm`}>
            Print checklist
          </button>
          <button type="button" onClick={() => setShoppingOpen(true)} disabled={lines.length === 0} className={`${btn.quiet} text-sm`}>
            Shopping list
          </button>
        </div>
      </div>
      <div className="h-7" />

      {/* Cards */}
      <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-[clamp(260px,18vw,380px)_minmax(0,1fr)]">
        <div className="hidden lg:sticky lg:top-6 lg:block">
          <CardPreview line={selected} showCollection={checkCollection} />
        </div>
        <div>{renderCards(viewProps.groups)}</div>
      </div>

      <SideBoards
        boards={sideBoards}
        renderCards={(groups) => renderCards(groups, true)}
        renderSearch={(board) => (
          <CardSearch
            compact
            board={board}
            label={`Add to ${board === "tokens" ? "tokens" : board === "maybe" ? "the maybeboard" : "considering"}`}
            placeholder={board === "tokens" ? "Search for a token" : "Search by card name"}
            inDeck={inDeck}
            owned={owned}
            showCollection={checkCollection}
            onAdd={(card) => addCard(card, board)}
            onSetCommander={setCommander}
          />
        )}
      />

      <div data-tour="stats" className="mt-16">
        <StatsSection
          deckId={deck.id}
          stats={stats}
          saved={savedStats}
          savedVersion={version?.versionNumber ?? 0}
          lines={withOwned}
          removed={removed}
          showCollection={checkCollection}
          deckName={deck.name}
          declaredBracket={declaredBracket}
        />
      </div>

      {assistant && <ProxiesSection lines={withOwned} proxies={proxies} onOpen={setProxyCardId} />}

      <CommandDock
        shown={dockVisible}
        search={<CardSearch dock inDeck={inDeck} owned={owned} showCollection={checkCollection} onAdd={addCard} onSetCommander={setCommander} />}
        views={<div role="group" aria-label="View" className="relative grid grid-cols-3 rounded-full border border-line p-1 bg-transparent">
              {/* The highlight slides between the three equal cells, moving only by transform. */}
              <span
                aria-hidden="true"
                className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-ink transition-transform duration-300 ease-[cubic-bezier(0.34,1.35,0.64,1)] motion-reduce:transition-none"
                style={{ transform: `translateX(${VIEWS.findIndex(([mode]) => mode === view) * 100}%)` }}
              />
              {VIEWS.map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={view === mode}
                  onClick={() => chooseView(mode)}
                  className={`relative min-h-7 min-w-[56px] [@media(pointer:coarse)]:min-h-10 rounded-full px-3 text-[13px] transition-colors duration-200 ${view === mode ? "text-bg" : "text-muted hover:text-ink"}`}
                >
                  {label}
                </button>
              ))}
            </div>}
        display={
          <>
            <div className="flex items-center gap-3">
                        <label htmlFor="group-by" className="text-sm text-muted">
                          Group by
                        </label>
                        <select
                          id="group-by"
                          value={group}
                          onChange={(event) => chooseGroup(event.target.value as GroupMode)}
                          className="min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-line bg-surface px-4 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {GROUP_MODES.map(([mode, label]) => (
                            <option key={mode} value={mode}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="flex items-center gap-3">
                        <label htmlFor="sort-by" className="text-sm text-muted">
                          Sort by
                        </label>
                        <select
                          id="sort-by"
                          value={sort}
                          onChange={(event) => chooseSort(event.target.value as SortMode)}
                          className="min-h-9 [@media(pointer:coarse)]:min-h-11 rounded-full border border-line bg-surface px-4 text-sm text-ink focus:border-ink focus:outline-none"
                        >
                          {SORT_MODES.map(([mode, label]) => (
                            <option key={mode} value={mode}>
                              {label}
                            </option>
                          ))}
                        </select>
                        <SortDirectionButton direction={sortDirection} onFlip={flipSortDirection} />
                      </div>
            <button
                        type="button"
                        role="switch"
                        aria-checked={checkCollection}
                        onClick={toggleCollectionCheck}
                        className="flex min-h-9 [@media(pointer:coarse)]:min-h-11 items-center gap-3 text-sm"
                      >
                        <span
                          aria-hidden="true"
                          className={`relative h-6 w-11 rounded-full border transition-colors ${checkCollection ? "border-accent-text bg-accent" : "border-line bg-surface"}`}
                        >
                          <span className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-ink transition-all ${checkCollection ? "left-5.5" : "left-0.5"}`} />
                        </span>
                        Check collection
                      </button>
            {view !== "list" && (
                        <label className="flex min-h-9 [@media(pointer:coarse)]:min-h-11 items-center gap-3 text-sm text-muted">
                          Size
                          <input
                            type="range"
                            min={SIZE_MIN}
                            max={SIZE_MAX}
                            step={10}
                            value={cardSize}
                            onChange={(event) => chooseSize(Number(event.target.value))}
                            aria-label="Card size"
                            aria-valuetext={`${cardSize} pixels wide`}
                            className="w-32 accent-[var(--accent-text)]"
                          />
                        </label>
                      )}
          </>
        }
        save={
          <>
            {canUndo && (
              <button type="button" onClick={undo} title="Undo the last change to the list (Ctrl or Cmd+Z)" className={btn.quiet}>
                Undo
              </button>
            )}
            {showDraft ? (
              !draftRowSeen && renderSaveButtons()
            ) : (
              <span className="hidden px-3 text-xs text-muted sm:inline">{version ? "All changes saved" : "No cards yet"}</span>
            )}
          </>
        }
      />

      {/* Overlays */}
      {touring && <Tour steps={DECK_TOUR} onClose={finishTour} />}
      <BackdropDialog
        open={backdropOpen}
        onClose={() => setBackdropOpen(false)}
        deckId={deck.id}
        current={backdrop}
        commanderArt={baseLines.find((line) => line.board === "commander")?.imageArtCrop ?? null}
        onChanged={setBackdrop}
      />
      <DescriptionDialog open={descriptionOpen} onClose={() => setDescriptionOpen(false)} deckId={deck.id} description={deck.description} onSaved={onReload} />
      <SampleHand open={handOpen} onClose={() => setHandOpen(false)} lines={lines} />
      <ShoppingList open={shoppingOpen} onClose={() => setShoppingOpen(false)} lines={withOwned} />
      <PrintChecklist name={deck.name} subtitle={version ? `version ${version.versionNumber}${dirty ? ", with unsaved changes" : ""}` : "draft"} lines={withOwned} showOwned={checkCollection} />
      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} deckName={deck.name} lines={lines} />
      <Dialog open={confirmApply} onClose={() => setConfirmApply(false)} label="Update the public version" size="sm">
        <div className="flex flex-col gap-5">
          <h2 className="font-display text-[44px] leading-none">This version is public</h2>
          <p className="text-[15px] leading-snug text-muted">
            Version {version?.versionNumber} is the one everyone sees on Explore. Applying your changes updates it for them too. To keep the public version as it is, save a new version instead.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={() => void applyChanges()} className={btn.large.primary}>
              Apply and update the public version
            </button>
            <button type="button" onClick={() => setConfirmApply(false)} className={btn.large.secondary}>
              Cancel
            </button>
          </div>
        </div>
      </Dialog>
      <CardHistoryDialog
        line={lineByKey(historyKey)}
        deckId={deck.id}
        timeline={timeline}
        current={version?.versionNumber ?? null}
        onClose={() => setHistoryKey(null)}
        onOpenVersion={selectVersion}
      />
      <MergeDialog
        timeline={timeline}
        publishedVersion={visibility === "public" ? publishedVersion : null}
        open={mergeBranch !== null}
        onClose={() => setMergeBranch(null)}
        deckId={deck.id}
        branch={mergeBranch}
          into={mergeInto}
        onMerged={(merged, deleted) => {
          setMergeBranch(null);
          setBranchesOpen(false);
          setToast(deleted ? "Brought into the main deck, and the variant was deleted" : `Brought into ${lineName(mergeInto?.name)}`);
          onSelectVersion(merged.versionNumber);
        }}
      />
      <Dialog open={pendingVersion !== null} onClose={() => setPendingVersion(null)} label="Unsaved changes" size="sm">
        <div className="flex flex-col gap-5">
          <h2 className="font-display text-[44px] leading-none">Unsaved changes</h2>
          <p className="text-[15px] leading-snug text-muted">Opening version {pendingVersion} throws away the edits you have not saved.</p>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                const target = pendingVersion;
                setPendingVersion(null);
                if (target !== null) onSelectVersion(target);
              }}
              className={btn.large.primary}
            >
              Discard and open v{pendingVersion}
            </button>
            <button type="button" onClick={() => setPendingVersion(null)} className={btn.large.secondary}>
              Keep editing
            </button>
          </div>
        </div>
      </Dialog>
      <BranchesDialog
        open={branchesOpen}
        onClose={() => setBranchesOpen(false)}
        deckId={deck.id}
        timeline={timeline}
        currentBranchId={version?.branchId ?? null}
        publishedVersion={visibility === "public" ? publishedVersion : null}
        locked={dirty}
        onMerge={(branch, into) => {
          setBranchesOpen(false);
          startMerge(branch, into);
        }}
        onChanged={branchesChanged}
      />
      <BranchMenu
        open={branchMenu !== null}
        anchor={(branchMenu ?? lastBranchMenu.current)?.anchor ?? null}
        branch={timeline.branches.find((branch) => branch.id === (branchMenu ?? lastBranchMenu.current)?.branchId)}
        deckId={deck.id}
        timeline={timeline}
        publishedVersion={visibility === "public" ? publishedVersion : null}
        locked={dirty}
        onMerge={startMerge}
        onChanged={branchesChanged}
        onClose={() => setBranchMenu(null)}
      />
      <VisibilityDialog
        open={visibilityOpen}
        onClose={() => setVisibilityOpen(false)}
        deckId={deck.id}
       
        timeline={timeline}
        visibility={visibility}
        publishedVersion={publishedVersion}
        publicHistory={publicHistory}
        currentVersion={version?.versionNumber ?? null}
        onChanged={(changed) => {
          setVisibility(changed.visibility);
          setPublishedVersion(changed.publishedVersion);
          setPublicHistory(changed.publicHistory);
          setToast(changed.visibility === "public" ? `Version ${changed.publishedVersion} is public` : "Deck is private");
        }}
      />
      <CardMenu
        target={menu}
        onClose={closeMenu}
        onPeek={(line) => setPeekKey(lineKey(line))}
        onPrinting={(line) => setPrintingKey(lineKey(line))}
        onSeparateCopy={addSeparateCopy}
        onTags={(line) => setTagKey(lineKey(line))}
        onQuantity={changeQuantity}
        onMove={moveLine}
        onSetCommander={makeCommander}
        onSetBackground={makeBackground}
        onSetPartner={makePartner}
        onHistory={(line) => setHistoryKey(lineKey(line))}
        onProxy={assistant ? (line) => setProxyCardId(proxyKey(line.cardId, line.copy)) : undefined}
        onSetLore={assistant ? () => setLoreOpen(true) : undefined}
        onRemove={removeLine}
        onNotify={setToast}
      />
      <CardPeek
        line={lineByKey(peekKey)}
        showCollection={checkCollection}
        onClose={() => setPeekKey(null)}
        onChangePrinting={(line) => {
          setPeekKey(null);
          setPrintingKey(lineKey(line));
        }}
        onMore={(line, x, y) => {
          setPeekKey(null);
          // The menu shuts on any scroll, so it opens only once the closing dialog has handed focus back.
          requestAnimationFrame(() => requestAnimationFrame(() => setMenu({ line, x, y })));
        }}
      />
      <PrintingPicker line={lineByKey(printingKey)} onClose={() => setPrintingKey(null)} onChoose={choosePrinting} onChooseCustom={chooseCustom} />
      <TagEditor line={lineByKey(tagKey)} suggestions={tagSuggestions} onClose={() => setTagKey(null)} onChange={setTags} />
      {assistant && (
      <ProxyPanel
        open={proxyCardId !== null}
        onClose={() => setProxyCardId(null)}
        cardId={proxyCardId}
        cardName={(() => {
          const line = lines.find((l) => proxyKey(l.cardId, l.copy) === proxyCardId);
          return line ? entryName(line.name, line.copy) : "";
        })()}
        cardImage={lines.find((l) => proxyKey(l.cardId, l.copy) === proxyCardId)?.imageNormal}
        deckId={deck.id}
        proxies={proxies}
        onNotify={setToast}
      />
      )}
      {assistant && (
      <LoreDialog
        open={loreOpen}
        onClose={() => {
          setLoreOpen(false);
          void proxies.retry();
        }}
        deckId={deck.id}
        commanderName={lines.find((line) => line.board === "commander")?.name ?? null}
      />
      )}
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onImport={(cards, replace) => importCards(cards, replace)} />
      <ImportDialog
        open={editListOpen}
        onClose={() => setEditListOpen(false)}
        title="Edit list"
        intro="The whole deck as text, one card per line. Change it by hand, or paste a new list over it."
        initialText={editListOpen ? exportDeck(lines, "plain", deck.name, true).text : ""}
        defaultReplace
        replaceLabel={null}
        submitLabel="Apply"
        confirmLabel={(count) => `Apply ${count} cards`}
        onImport={(cards) => importCards(cards, true, "Applied")}
      />
      <AdvancedSearch
        open={advancedOpen}
        onClose={() => setAdvancedOpen(false)}
        inDeck={inDeck}
        commanderIdentity={lines.find((line) => line.board === "commander")?.colorIdentity ?? null}
        commanderArtUrl={baseLines.find((line) => line.board === "commander")?.imageArtCrop ?? null}
        onAdd={addCard}
        onSetCommander={setCommander}
        onEditList={() => setEditListOpen(true)}
      />

      <Presence show={undoDelete !== null} y={14} className={`fixed ${dockVisible ? "bottom-[84px]" : "bottom-6"} left-1/2 z-50 -translate-x-1/2`}>
        <div role="status" className="flex items-center gap-2 rounded-full border border-line bg-bg py-1.5 pr-1.5 pl-5 text-sm shadow-2xl">
          Deleted v{undoShown.current}
          <button type="button" onClick={() => void undoDeleteVersion(undoShown.current)} className={`${btn.secondary} !min-h-9 px-4 text-sm`}>
            Undo
          </button>
        </div>
      </Presence>
      {toast && undoDelete === null && (
        <p role="status" className={`fixed ${dockVisible ? "bottom-[84px]" : "bottom-6"} left-1/2 z-50 -translate-x-1/2 rounded-full border border-line bg-bg px-5 py-3 text-sm shadow-2xl`}>
          {toast}
        </p>
      )}
    </div>
  );
}
