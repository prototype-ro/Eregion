"use client";

/*
 * Asset bench: drop painted layers into slots and see them composed live as a play table, to settle the look before
 * the real table is built. Development only. The owner's images stay in this browser (object URLs + IndexedDB).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CARDS } from "../table-lab/mock";
import { BenchScene } from "./BenchScene";
import { blobUrl, blurred, canvasUrl, cutBlack, detectOpening, dropBlobUrl, forgetVariant, loadImage, looksOnBlack, storedVariants, storeVariant } from "./bench-images";
import { BUILTIN, CHOICE_DEFAULT, CURRENT, NONE, SLOTS, type Choice, type CornerPart, type Resolved, type Settings, type SlotDef, type SlotId, type Snapshot, type Variant } from "./bench-model";

const KEY = "table-bench:v1";
const serif = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif';
const mono = "var(--font-mono), ui-monospace, monospace";
const gold = "#ead9a8";
const line = "rgba(234,217,168,0.2)";
const BASE = "#05060d";

/* ---- turning a chosen variant into a picture that can be shown ---- */

interface Source { url: string | null; cut: boolean; threshold: number; feather: number; frame: boolean; blur: number }

function useProcessed({ url, cut, threshold, feather, frame, blur }: Source): Resolved | null {
  const [out, setOut] = useState<Resolved | null>(null);
  const made = useRef<string | null>(null);
  useEffect(() => {
    if (!url) {
      setOut(null);
      return;
    }
    let dead = false;
    const heavy = cut || blur > 0;
    const timer = setTimeout(async () => {
      try {
        const img = await loadImage(url);
        const canvas = cut ? cutBlack(img, threshold, feather, frame) : blur > 0 ? blurred(img, blur) : null;
        const next = canvas ? await canvasUrl(canvas, cut ? "image/png" : "image/jpeg") : url;
        if (dead) {
          if (canvas) URL.revokeObjectURL(next);
          return;
        }
        const open = frame ? detectOpening(canvas ?? img) ?? undefined : undefined;
        const old = made.current;
        made.current = canvas ? next : null;
        setOut({ url: next, w: img.naturalWidth, h: img.naturalHeight, open });
        // The old processed picture is freed a moment later, once nothing draws it any more.
        if (old) setTimeout(() => URL.revokeObjectURL(old), 2000);
      } catch {
        if (!dead) setOut(null);
      }
    }, heavy ? 140 : 0);
    return () => {
      dead = true;
      clearTimeout(timer);
    };
  }, [url, cut, threshold, feather, frame, blur]);
  return out;
}

const mainUrl = (v: Variant | null) => (!v ? null : v.builtin ? v.src ?? null : v.blob ? blobUrl(v.blob) : null);
const partUrl = (v: Variant | null, part: CornerPart) => (!v ? null : v.builtin ? v.srcs?.[part] ?? null : v.extra?.[part] ? blobUrl(v.extra[part] as Blob) : null);
const source = (v: Variant | null, url: string | null, frame = false, blur = 0): Source => ({ url, cut: v?.cut ?? false, threshold: v?.threshold ?? 26, feather: v?.feather ?? 1, frame, blur });

/* ---- small panel parts ---- */

const button: React.CSSProperties = { minHeight: 36, padding: "0 12px", border: `1px solid ${line}`, borderRadius: 3, background: "#12131b", color: gold, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" };
const field: React.CSSProperties = { minHeight: 36, padding: "0 10px", border: `1px solid ${line}`, borderRadius: 3, background: "#07080d", color: "#e9e4d4", fontSize: 12, minWidth: 0 };

function Slider({ label, value, min, max, step, onChange, digits = 2 }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void; digits?: number }) {
  return (
    <label style={{ display: "grid", gridTemplateColumns: "104px 1fr 44px", alignItems: "center", gap: 8, minHeight: 28 }}>
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} style={{ width: "100%", accentColor: "#c9a85a" }} />
      <span style={{ fontFamily: mono, fontSize: 11, textAlign: "right", color: "#9a947f" }}>{value.toFixed(digits)}</span>
    </label>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ borderTop: `1px solid ${line}`, padding: "12px 14px 14px" }}>
      <h2 style={{ margin: "0 0 8px", fontFamily: serif, fontSize: 13, fontWeight: 400, letterSpacing: "0.14em", textTransform: "uppercase", color: gold }}>{title}</h2>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 4 }}>{children}</div>
    </section>
  );
}

function Thumb({ url, label, chosen, onClick }: { url: string | null; label: string; chosen: boolean; onClick: () => void }) {
  return (
    <button type="button" title={label} aria-label={label} aria-pressed={chosen} onClick={onClick} style={{ width: 58, height: 44, padding: 0, flex: "none", border: `1px solid ${chosen ? gold : line}`, outline: chosen ? `1px solid ${gold}` : "none", borderRadius: 3, background: url ? `#1a1c26 url(${url}) center / contain no-repeat` : "#07080d", color: "#9a947f", fontSize: 11, cursor: "pointer" }}>
      {url ? "" : "None"}
    </button>
  );
}

const pickImages = (list: FileList | null | undefined) => Array.from(list ?? []).filter((file) => file.type.startsWith("image/"));

interface SlotBoxProps {
  slot: SlotDef;
  variants: Variant[];
  chosen: string;
  active: boolean;
  onActivate: () => void;
  onChoose: (id: string) => void;
  onAdd: (files: File[]) => void;
  onPatch: (id: string, patch: Partial<Variant>) => void;
  onDelete: (id: string) => void;
}

function SlotBox({ slot, variants, chosen, active, onActivate, onChoose, onAdd, onPatch, onDelete }: SlotBoxProps) {
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const current = variants.find((variant) => variant.id === chosen) ?? null;
  const setPart = (part: CornerPart, file: File | null) => {
    if (!current) return;
    const extra = { ...(current.extra ?? {}) };
    if (file) extra[part] = file;
    else delete extra[part];
    onPatch(current.id, { extra });
  };
  return (
    <div
      data-slot={slot.id}
      tabIndex={0}
      onFocus={onActivate}
      onPointerDown={onActivate}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); onActivate(); onAdd(pickImages(event.dataTransfer.files)); }}
      style={{ padding: "10px 14px 12px", borderTop: `1px solid ${line}`, borderLeft: `2px solid ${active ? gold : "transparent"}`, background: over ? "#1a1c26" : "transparent", outline: "none" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: gold, fontSize: 13 }}>{slot.label}</div>
          <div style={{ color: "#8d8773", fontSize: 11 }}>{active ? "Paste lands here. " : ""}{slot.hint}</div>
        </div>
        <button type="button" style={button} onClick={() => picker.current?.click()}>Add image</button>
        <input ref={picker} data-picker={slot.id} type="file" accept="image/*" multiple hidden onChange={(event) => { onAdd(pickImages(event.target.files)); event.target.value = ""; }} />
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {variants.map((variant) => (
          <Thumb key={variant.id} url={mainUrl(variant)} label={variant.name} chosen={variant.id === chosen} onClick={() => onChoose(variant.id)} />
        ))}
        {slot.none && <Thumb url={null} label="None" chosen={chosen === NONE} onClick={() => onChoose(NONE)} />}
      </div>
      {current && (
        <div style={{ marginTop: 8, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
          {current.builtin ? (
            <div style={{ color: "#b9b29b", fontSize: 12 }}>{current.name}</div>
          ) : (
            <div style={{ display: "flex", gap: 6 }}>
              <input aria-label={`${slot.label} variant name`} value={current.name} onChange={(event) => onPatch(current.id, { name: event.target.value })} style={{ ...field, flex: 1 }} />
              <button type="button" style={button} onClick={() => onDelete(current.id)}>Delete</button>
            </div>
          )}
          {!current.builtin && (
            <>
              <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 28 }}>
                <input type="checkbox" checked={current.cut} onChange={(event) => onPatch(current.id, { cut: event.target.checked })} style={{ accentColor: "#c9a85a" }} />
                Remove black background
              </label>
              {current.cut && (
                <>
                  <Slider label="Threshold" value={current.threshold} min={2} max={120} step={1} digits={0} onChange={(threshold) => onPatch(current.id, { threshold })} />
                  <Slider label="Feather" value={current.feather} min={0} max={6} step={1} digits={0} onChange={(feather) => onPatch(current.id, { feather })} />
                </>
              )}
              {slot.id === "corners" && (
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 4 }}>
                  <div style={{ color: "#8d8773", fontSize: 11 }}>This image is the top left corner. The others are mirrored from it unless you give their own:</div>
                  {(["tr", "bl", "br"] as CornerPart[]).map((part) => (
                    <label key={part} style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 36 }}>
                      <span style={{ width: 84, flex: "none" }}>{part === "tr" ? "Top right" : part === "bl" ? "Bottom left" : "Bottom right"}</span>
                      {current.extra?.[part] ? (
                        <>
                          <span style={{ width: 36, height: 36, border: `1px solid ${line}`, background: `#1a1c26 url(${blobUrl(current.extra[part] as Blob)}) center / contain no-repeat` }} />
                          <button type="button" style={button} onClick={() => setPart(part, null)}>Mirror instead</button>
                        </>
                      ) : (
                        <input data-part={part} type="file" accept="image/*" onChange={(event) => { const file = pickImages(event.target.files)[0]; if (file) setPart(part, file); event.target.value = ""; }} style={{ fontSize: 11, color: "#9a947f", flex: 1, minWidth: 0, width: 0 }} />
                      )}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---- interface mock ---- */

function Piece({ url, style, flip, children }: { url: string | null; style: React.CSSProperties; flip?: string; children?: React.ReactNode }) {
  return (
    <div style={{ position: "absolute", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: serif, color: gold, textShadow: "0 1px 2px #000", ...style }}>
      {url && <div style={{ position: "absolute", inset: 0, backgroundImage: `url(${url})`, backgroundSize: "100% 100%", backgroundRepeat: "no-repeat", transform: flip }} />}
      <span style={{ position: "relative" }}>{children}</span>
    </div>
  );
}

let counter = 0;
const newId = () => `own:${Date.now().toString(36)}${(counter++).toString(36)}`;

function readSaved(): { settings: Settings; choice: Choice; snapshots: Snapshot[]; side: "left" | "right" } | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    return {
      settings: { ...CURRENT, ...(saved.settings ?? {}) },
      choice: { ...CHOICE_DEFAULT, ...(saved.choice ?? {}) },
      snapshots: Array.isArray(saved.snapshots) ? saved.snapshots : [],
      side: saved.side === "left" ? "left" : "right",
    };
  } catch {
    return null;
  }
}

export function TableBench() {
  const [settings, setSettings] = useState<Settings>(CURRENT);
  const [choice, setChoice] = useState<Choice>(CHOICE_DEFAULT);
  const [own, setOwn] = useState<Variant[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [side, setSide] = useState<"left" | "right">("right");
  const [panel, setPanel] = useState(true);
  const [active, setActiveState] = useState<SlotId>("backdrop");
  // Also kept in a ref, so a paste right after clicking a slot lands in that slot.
  const activeRef = useRef<SlotId>("backdrop");
  const setActive = useCallback((slot: SlotId) => {
    activeRef.current = slot;
    setActiveState(slot);
  }, []);
  const [ready, setReady] = useState(false);
  const [note, setNote] = useState("");
  const [flash, setFlash] = useState("");
  const [snapName, setSnapName] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [stage, setStage] = useState({ w: 1600, h: 900 });

  const host = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);
  const scene = useRef<BenchScene | null>(null);

  /* load what was saved, once */
  useEffect(() => {
    const saved = readSaved();
    if (saved) {
      setSettings(saved.settings);
      setChoice(saved.choice);
      setSnapshots(saved.snapshots);
      setSide(saved.side);
    }
    let dead = false;
    storedVariants().then((rows) => {
      if (dead) return;
      setOwn(rows);
      setReady(true);
    });
    return () => { dead = true; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ settings, choice, snapshots, side }));
    } catch {
      /* the page works without storage */
    }
  }, [ready, settings, choice, snapshots, side]);

  const all = useMemo(() => [...BUILTIN, ...own], [own]);
  const pick = useCallback((slot: SlotId): Variant | null => {
    if (choice[slot] === NONE && SLOTS.find((def) => def.id === slot)?.none) return null;
    return all.find((variant) => variant.slot === slot && variant.id === choice[slot]) ?? BUILTIN.find((variant) => variant.slot === slot) ?? null;
  }, [all, choice]);

  const v = { backdrop: pick("backdrop"), board: pick("board"), frame: pick("frame"), back: pick("back"), corners: pick("corners"), medal: pick("medal"), medalSmall: pick("medalSmall"), bar: pick("bar"), shield: pick("shield") };
  const backdrop = useProcessed(source(v.backdrop, mainUrl(v.backdrop), false, settings.backdropBlur));
  const board = useProcessed(source(v.board, mainUrl(v.board)));
  const frame = useProcessed(source(v.frame, mainUrl(v.frame), true));
  const back = useProcessed(source(v.back, mainUrl(v.back)));
  const cornerTl = useProcessed(source(v.corners, mainUrl(v.corners)));
  const cornerTr = useProcessed(source(v.corners, partUrl(v.corners, "tr")));
  const cornerBl = useProcessed(source(v.corners, partUrl(v.corners, "bl")));
  const cornerBr = useProcessed(source(v.corners, partUrl(v.corners, "br")));
  const medal = useProcessed(source(v.medal, mainUrl(v.medal)));
  const medalSmall = useProcessed(source(v.medalSmall, mainUrl(v.medalSmall)));
  const bar = useProcessed(source(v.bar, mainUrl(v.bar)));
  const shield = useProcessed(source(v.shield, mainUrl(v.shield)));

  /* the 3D scene */
  useEffect(() => {
    if (!host.current) return;
    const made = new BenchScene(host.current);
    scene.current = made;
    return () => {
      made.dispose();
      scene.current = null;
    };
  }, []);
  useEffect(() => {
    scene.current?.update(settings, { board, frame, back, backdrop: settings.backdropMode === "plane" ? backdrop : null });
  }, [settings, board, frame, back, backdrop]);

  useEffect(() => {
    const box = main.current;
    if (!box) return;
    const watch = new ResizeObserver(() => setStage({ w: box.clientWidth, h: box.clientHeight }));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  /* variants */
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const persist = useCallback((variant: Variant, wait: number) => {
    const pending = timers.current.get(variant.id);
    if (pending) clearTimeout(pending);
    timers.current.set(variant.id, setTimeout(() => {
      timers.current.delete(variant.id);
      storeVariant(variant).then((ok) => { if (!ok) setNote("Browser storage is not available. Your images work now but will not survive a reload."); });
    }, wait));
  }, []);

  const addFiles = useCallback(async (slot: SlotId, files: File[]) => {
    if (files.length === 0) return;
    const kind = SLOTS.find((def) => def.id === slot)?.kind ?? "photo";
    const made: Variant[] = [];
    for (const file of files) {
      let cut = false;
      if (kind !== "photo") {
        try {
          cut = looksOnBlack(await loadImage(blobUrl(file)));
        } catch {
          continue;
        }
      }
      const name = file.name && file.name !== "image.png" ? file.name.replace(/\.[a-z0-9]+$/i, "") : `Pasted ${new Date().toLocaleTimeString()}`;
      made.push({ id: newId(), slot, name, builtin: false, blob: file, cut, threshold: 26, feather: 1 });
    }
    if (made.length === 0) return;
    setOwn((list) => [...list, ...made]);
    setChoice((current) => ({ ...current, [slot]: made[made.length - 1].id }));
    for (const variant of made) persist(variant, 0);
  }, [persist]);

  const patch = useCallback((id: string, change: Partial<Variant>) => {
    setOwn((list) => list.map((variant) => {
      if (variant.id !== id) return variant;
      const next = { ...variant, ...change };
      persist(next, 400);
      return next;
    }));
  }, [persist]);

  const remove = useCallback((id: string) => {
    setOwn((list) => {
      const gone = list.find((variant) => variant.id === id);
      if (gone) {
        // Freed a moment later, after the screen has stopped showing it.
        setTimeout(() => {
          dropBlobUrl(gone.blob);
          for (const blob of Object.values(gone.extra ?? {})) dropBlobUrl(blob);
        }, 2000);
      }
      return list.filter((variant) => variant.id !== id);
    });
    forgetVariant(id);
  }, []);

  /* snapshots */
  const say = useCallback((text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash((now) => (now === text ? "" : now)), 1400);
  }, []);
  const saveSnapshot = () => {
    const name = snapName.trim() || `Look ${snapshots.length + 1}`;
    setSnapshots((list) => [...list.filter((snap) => snap.name !== name), { name, settings, choice }]);
    setSnapName("");
    say(`Saved ${name}`);
  };
  const loadSnapshot = useCallback((snap: Snapshot) => {
    setSettings({ ...CURRENT, ...snap.settings });
    setChoice({ ...CHOICE_DEFAULT, ...snap.choice });
    say(snap.name);
  }, [say]);

  /* keys and paste */
  useEffect(() => {
    const typing = (target: EventTarget | null) => target instanceof HTMLInputElement && (target.type === "text" || target.type === "") || target instanceof HTMLTextAreaElement;
    const onKey = (event: KeyboardEvent) => {
      if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "h" || event.key === "H") setPanel((open) => !open);
      else if (/^[1-9]$/.test(event.key)) {
        const snap = snapshots[Number(event.key) - 1];
        if (snap) loadSnapshot(snap);
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = pickImages(event.clipboardData?.files);
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(activeRef.current, files);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste);
    };
  }, [snapshots, loadSnapshot, addFiles]);

  const set = <K extends keyof Settings>(key: K) => (value: Settings[K]) => setSettings((current) => ({ ...current, [key]: value }));

  const exportJson = () => {
    const assets: Record<string, unknown> = {};
    for (const def of SLOTS) {
      const variant = pick(def.id);
      assets[def.id] = !variant ? "none" : variant.cut ? { name: variant.name, removeBlack: { threshold: variant.threshold, feather: variant.feather } } : variant.name;
    }
    return JSON.stringify({ settings, assets, frameOpening: frame?.open ?? null }, null, 2);
  };
  const copy = async () => {
    const text = exportJson();
    try {
      await navigator.clipboard.writeText(text);
      setCopied(null);
      say("Settings copied");
    } catch {
      // No clipboard permission: show the text so it can be copied by hand.
      setCopied(text);
    }
  };

  /* layout numbers */
  const u = settings.uiScale;
  const hs = settings.handSize;
  const k = Math.max(1, 1.75 / (stage.w / Math.max(1, stage.h)));
  const hand = CARDS.filter((card) => card.kind === "hand");
  const mid = (hand.length - 1) / 2;
  const rivals: Array<[string, number]> = [["Mirel", 9], ["Thane", 26], ["Orla", 31]];
  const onScreen = settings.backdropMode === "screen" && backdrop;
  const fadeTop = Math.round(settings.bottomFade * 100);
  const corner = 190 * u;

  return (
    <main ref={main} style={{ position: "fixed", inset: 0, overflow: "hidden", background: backdrop ? BASE : "radial-gradient(120% 90% at 50% 0%, #5a2a1c 0%, #2a1730 22%, #0e1026 52%, #05060d 100%)" }}>
      {onScreen && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            data-backdrop
            src={backdrop.url}
            alt=""
            style={{ position: "absolute", left: "50%", top: "50%", height: (stage.h * settings.backdropScale) / k, width: "auto", maxWidth: "none", transform: `translate(-50%, -50%) translate(${(settings.backdropX / 100) * stage.h / k}px, ${(settings.backdropY / 100) * stage.h / k}px)`, pointerEvents: "none", userSelect: "none" }}
          />
          <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: `linear-gradient(to top, ${BASE} 0%, rgba(5,6,13,0.55) ${fadeTop / 2}%, rgba(5,6,13,0) ${fadeTop}%), rgba(5,6,13,${settings.backdropDim})` }} />
        </>
      )}
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: `radial-gradient(75% 70% at 50% 48%, rgba(0,0,0,0) 55%, rgba(0,0,0,${Math.min(1, settings.vignette * 1.2)}) 100%)` }} />

      {settings.showInterface && (
        <div style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
          <Piece url={cornerTl?.url ?? null} style={{ left: 0, top: 0, width: corner, height: corner }} />
          <Piece url={cornerTr?.url ?? cornerTl?.url ?? null} flip={cornerTr ? undefined : "scaleX(-1)"} style={{ right: 0, top: 0, width: corner, height: corner }} />
          <Piece url={cornerBl?.url ?? cornerTl?.url ?? null} flip={cornerBl ? undefined : "scaleY(-1)"} style={{ left: 0, bottom: 0, width: corner, height: corner }} />
          <Piece url={cornerBr?.url ?? cornerTl?.url ?? null} flip={cornerBr ? undefined : "scale(-1, -1)"} style={{ right: 0, bottom: 0, width: corner, height: corner }} />

          <Piece url={bar?.url ?? null} style={{ left: "50%", top: 10 * u, width: 420 * u, height: 72 * u, marginLeft: -210 * u, fontSize: 17 * u, letterSpacing: "0.14em" }}>
            TURN 7 &nbsp;·&nbsp; YOUR MAIN PHASE
          </Piece>

          {rivals.map(([name, life], i) => (
            <div key={name} style={{ position: "absolute", right: 34 * u, top: (96 + i * 92) * u, display: "flex", alignItems: "center", gap: 10 * u, fontFamily: serif, color: gold, textShadow: "0 1px 3px #000" }}>
              <span style={{ fontSize: 16 * u, letterSpacing: "0.06em" }}>{name}</span>
              <Piece url={medalSmall?.url ?? null} style={{ position: "relative", width: 74 * u, height: 74 * u, fontSize: 26 * u }}>{life}</Piece>
            </div>
          ))}

          <Piece url={medal?.url ?? null} style={{ left: 30 * u, bottom: 30 * u, width: 132 * u, height: 132 * u, fontSize: 48 * u }}>34</Piece>
          <div style={{ position: "absolute", left: 172 * u, bottom: 76 * u, fontFamily: serif, color: gold, fontSize: 18 * u, letterSpacing: "0.08em", textShadow: "0 1px 3px #000" }}>Aldis</div>

          <Piece url={shield?.url ?? null} style={{ right: 44 * u, bottom: 150 * u, width: 84 * u, height: 122 * u, fontSize: 30 * u, paddingTop: 6 * u }}>62</Piece>
          <Piece url={bar?.url ?? null} style={{ right: 150 * u, bottom: 22 * u, width: 300 * u, height: 62 * u, fontSize: 16 * u, letterSpacing: "0.16em" }}>PASS</Piece>
        </div>
      )}

      {settings.showInterface && (
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 150 * hs, display: "flex", alignItems: "flex-end", justifyContent: "center", pointerEvents: "none" }}>
          {hand.map((card, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={card.name} src={card.full} alt={card.name} style={{ height: 200 * hs, width: "auto", maxWidth: "none", marginLeft: i === 0 ? 0 : -44 * hs, transform: `translateY(${(Math.abs(i - mid) * 8 + 62) * hs}px) rotate(${(i - mid) * 3.5}deg)`, borderRadius: 9 * hs, boxShadow: "0 10px 24px rgba(0,0,0,0.7)" }} />
          ))}
        </div>
      )}

      {flash && (
        <div role="status" style={{ position: "absolute", left: side === "right" ? 20 : undefined, right: side === "left" ? 20 : undefined, top: 16, padding: "8px 14px", border: `1px solid ${line}`, background: "#0b0c12", color: gold, fontFamily: serif, fontSize: 15, letterSpacing: "0.06em" }}>{flash}</div>
      )}

      {panel && (
        <aside data-panel style={{ position: "absolute", top: 0, bottom: 0, [side]: 0, width: 344, overflowY: "auto", overflowX: "hidden", background: "#0b0c12", borderLeft: side === "right" ? `1px solid ${line}` : undefined, borderRight: side === "left" ? `1px solid ${line}` : undefined, color: "#cfc8b4", fontSize: 12, lineHeight: 1.35 }}>
          <header style={{ position: "sticky", top: 0, zIndex: 2, background: "#0b0c12", padding: "12px 14px", borderBottom: `1px solid ${line}` }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <h1 style={{ margin: 0, flex: 1, fontFamily: serif, fontSize: 17, fontWeight: 400, letterSpacing: "0.1em", color: gold }}>Asset bench</h1>
              <button type="button" style={{ ...button, minHeight: 36 }} onClick={() => setSide(side === "right" ? "left" : "right")}>Move {side === "right" ? "left" : "right"}</button>
            </div>
            <p style={{ margin: "6px 0 0", color: "#8d8773", fontSize: 11 }}>H hides this panel. Keys 1 to 9 jump between saved looks. Your images stay in this browser.</p>
            {note && <p style={{ margin: "6px 0 0", color: "#e0a070", fontSize: 11 }}>{note}</p>}
          </header>

          <Group title="Compare looks">
            <div style={{ display: "flex", gap: 6 }}>
              <input aria-label="Name for this look" placeholder={`Look ${snapshots.length + 1}`} value={snapName} onChange={(event) => setSnapName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveSnapshot(); }} style={{ ...field, flex: 1 }} />
              <button type="button" data-snap-save style={button} onClick={saveSnapshot}>Snapshot</button>
            </div>
            {snapshots.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                {snapshots.map((snap, i) => (
                  <span key={snap.name} style={{ display: "inline-flex" }}>
                    <button type="button" data-snap={snap.name} style={{ ...button, borderRight: "none", borderRadius: "3px 0 0 3px" }} onClick={() => loadSnapshot(snap)}>
                      {i < 9 && <span style={{ fontFamily: mono, color: "#9a947f", marginRight: 6 }}>{i + 1}</span>}{snap.name}
                    </button>
                    <button type="button" aria-label={`Delete look ${snap.name}`} style={{ ...button, padding: "0 9px", borderRadius: "0 3px 3px 0", color: "#9a947f" }} onClick={() => setSnapshots((list) => list.filter((item) => item.name !== snap.name))}>×</button>
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
              <button type="button" data-copy style={{ ...button, flex: 1 }} onClick={copy}>Copy these settings</button>
              <button type="button" style={button} onClick={() => { setSettings(CURRENT); setChoice(CHOICE_DEFAULT); }}>Reset</button>
            </div>
            {copied !== null && <textarea readOnly aria-label="Settings to copy" value={copied} onFocus={(event) => event.target.select()} style={{ ...field, height: 120, padding: 8, fontFamily: mono, fontSize: 10 }} />}
          </Group>

          <div>
            <h2 style={{ margin: 0, padding: "12px 14px 8px", borderTop: `1px solid ${line}`, fontFamily: serif, fontSize: 13, fontWeight: 400, letterSpacing: "0.14em", textTransform: "uppercase", color: gold }}>Painted layers</h2>
            <p style={{ margin: 0, padding: "0 14px 10px", color: "#8d8773", fontSize: 11 }}>Drop an image on a slot, use Add image, or click a slot and paste.</p>
            {SLOTS.map((def) => (
              <SlotBox
                key={def.id}
                slot={def}
                variants={all.filter((variant) => variant.slot === def.id)}
                chosen={pick(def.id)?.id ?? NONE}
                active={active === def.id}
                onActivate={() => setActive(def.id)}
                onChoose={(id) => setChoice((current) => ({ ...current, [def.id]: id }))}
                onAdd={(files) => addFiles(def.id, files)}
                onPatch={patch}
                onDelete={remove}
              />
            ))}
          </div>

          <Group title="Backdrop">
            <div style={{ display: "flex", gap: 6, marginBottom: 4 }}>
              {([["screen", "Fixed picture"], ["plane", "Plane in the scene"]] as const).map(([mode, label]) => (
                <button key={mode} type="button" data-mode={mode} aria-pressed={settings.backdropMode === mode} style={{ ...button, flex: 1, borderColor: settings.backdropMode === mode ? gold : line, color: settings.backdropMode === mode ? gold : "#9a947f" }} onClick={() => set("backdropMode")(mode)}>{label}</button>
              ))}
            </div>
            <Slider label="Left / right" value={settings.backdropX} min={-60} max={60} step={0.5} digits={1} onChange={set("backdropX")} />
            <Slider label="Up / down" value={settings.backdropY} min={-90} max={60} step={0.5} digits={1} onChange={set("backdropY")} />
            <Slider label="Scale" value={settings.backdropScale} min={0.6} max={3} step={0.01} onChange={set("backdropScale")} />
            <Slider label="Blur" value={settings.backdropBlur} min={0} max={12} step={0.5} digits={1} onChange={set("backdropBlur")} />
            <Slider label="Dim" value={settings.backdropDim} min={0} max={0.9} step={0.01} onChange={set("backdropDim")} />
            <Slider label="Bottom fade" value={settings.bottomFade} min={0} max={1} step={0.01} onChange={set("bottomFade")} />
          </Group>

          <Group title="Camera">
            <Slider label="Tilt" value={settings.tilt} min={25} max={90} step={0.5} digits={1} onChange={set("tilt")} />
            <Slider label="Distance" value={settings.distance} min={0.7} max={2.4} step={0.01} onChange={set("distance")} />
            <Slider label="Lens" value={settings.lens} min={14} max={60} step={0.5} digits={1} onChange={set("lens")} />
            <Slider label="Board down" value={settings.boardDrop} min={-0.2} max={0.3} step={0.005} digits={3} onChange={set("boardDrop")} />
          </Group>

          <Group title="Board and cards">
            <Slider label="Board size" value={settings.boardSize} min={0.6} max={1.6} step={0.01} onChange={set("boardSize")} />
            <Slider label="Card size" value={settings.cardSize} min={0.6} max={1.8} step={0.01} onChange={set("cardSize")} />
            <Slider label="Cards" value={settings.cards} min={10} max={80} step={1} digits={0} onChange={set("cards")} />
            <Slider label="Tapped share" value={settings.tapped} min={0} max={1} step={0.05} onChange={set("tapped")} />
          </Group>

          <Group title="Light">
            <Slider label="Shadow" value={settings.shadow} min={0} max={1} step={0.01} onChange={set("shadow")} />
            <Slider label="Card warmth" value={settings.warmth} min={0} max={1} step={0.01} onChange={set("warmth")} />
            <Slider label="Warm light" value={settings.glow} min={0} max={1} step={0.01} onChange={set("glow")} />
            <Slider label="Vignette" value={settings.vignette} min={0} max={1} step={0.01} onChange={set("vignette")} />
          </Group>

          <Group title="Interface">
            <label style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 28 }}>
              <input type="checkbox" checked={settings.showInterface} onChange={(event) => set("showInterface")(event.target.checked)} style={{ accentColor: "#c9a85a" }} />
              Show interface and hand
            </label>
            <Slider label="Interface scale" value={settings.uiScale} min={0.6} max={1.6} step={0.01} onChange={set("uiScale")} />
            <Slider label="Hand size" value={settings.handSize} min={0.6} max={1.8} step={0.01} onChange={set("handSize")} />
          </Group>
        </aside>
      )}
    </main>
  );
}
