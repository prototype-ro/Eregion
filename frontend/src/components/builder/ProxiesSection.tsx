"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import { entryName, proxyKey } from "@/lib/entries";
import { pending, runBatch } from "@/lib/proxy";
import type { useProxies } from "@/lib/useProxies";
import type { DeckCardLine, ProxyMode } from "@/lib/types";
import { btn } from "@/lib/ui";

type Proxies = ReturnType<typeof useProxies>;

interface Props {
  lines: DeckCardLine[];
  proxies: Proxies;
  /** Opens an entry's proxy thread, by its proxy key (the card id for a card's first entry). */
  onOpen: (key: string) => void;
}

const CONCURRENCY = 3;

/**
 * The deck's lore and parameters, every card with its proxy status, and a batch generate over the cards you tick.
 * A card with separate entries has a row, and a thread, for each.
 */
export function ProxiesSection({ lines, proxies, onOpen }: Props) {
  const cards = useMemo(() => {
    const seen = new Map<string, DeckCardLine>();
    for (const line of lines) {
      const key = proxyKey(line.cardId, line.copy);
      if (line.board !== "tokens" && !seen.has(key)) seen.set(key, line);
    }
    return [...seen.values()];
  }, [lines]);

  const [params, setParams] = useState(proxies.lore.mjParams ?? "");
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<ProxyMode>("NICKNAME");
  const [progress, setProgress] = useState<{ finished: number; total: number } | null>(null);
  const [failures, setFailures] = useState<Map<string, string>>(new Map());
  const abort = useRef<AbortController | null>(null);

  const [saving, setSaving] = useState(false);
  const [rules, setRules] = useState(proxies.memory.rules ?? "");
  const [rulesMessage, setRulesMessage] = useState<string | null>(null);
  const [lesson, setLesson] = useState("");
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const syncedRules = useRef(proxies.memory.rules ?? "");
  // The value the field was last synced to. A field that differs from it holds unsaved edits and is left alone.
  const synced = useRef({ params: proxies.lore.mjParams ?? "" });

  useEffect(() => () => abort.current?.abort(), []);

  useEffect(() => {
    const incoming = { params: proxies.lore.mjParams ?? "" };
    setParams((current) => (current === synced.current.params ? incoming.params : current));
    synced.current = incoming;
  }, [proxies.lore.mjParams]);

  // Same rule as the parameters field: follow the saved rules unless the field holds unsaved edits.
  useEffect(() => {
    const incoming = proxies.memory.rules ?? "";
    setRules((current) => (current === syncedRules.current ? incoming : current));
    syncedRules.current = incoming;
  }, [proxies.memory.rules]);

  const rulesDirty = rules !== (proxies.memory.rules ?? "");

  async function memoryCall(work: () => Promise<void>) {
    setMemoryBusy(true);
    setMemoryError(null);
    try {
      await work();
    } catch (err) {
      setMemoryError(err instanceof ApiError ? err.message : "Could not save.");
    } finally {
      setMemoryBusy(false);
    }
  }

  const byCard = new Map(proxies.treatments.map((t) => [proxyKey(t.cardId, t.copy), t]));
  const dirty = params !== (proxies.lore.mjParams ?? "");
  const running = progress !== null;

  async function save() {
    setSaving(true);
    try {
      // The deck lore itself lives in the Lore section; here only the Midjourney parameters change.
      await proxies.saveParams(params);
      setSavedMessage("Saved");
    } catch (err) {
      setSavedMessage(err instanceof ApiError ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  async function generateSelected(ids: string[]) {
    if (ids.length === 0) return;
    const controller = new AbortController();
    abort.current = controller;
    setFailures(new Map());
    setProgress({ finished: 0, total: ids.length });
    const result = await runBatch(
      ids,
      async (id) => {
        await proxies.generate(id, mode);
      },
      { concurrency: CONCURRENCY, signal: controller.signal, onProgress: (finished) => setProgress({ finished, total: ids.length }) },
    );
    setFailures(new Map(result.failed.map(({ item, error }) => [item, error instanceof ApiError ? error.message : "Failed"])));
    setProgress(null);
    setSelected(new Set(result.failed.map(({ item }) => item)));
  }

  const toggle = (id: string) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section aria-label="Proxies" className="mt-16 flex flex-col gap-6">
      <h2 className="font-display text-[44px] leading-none">Proxies</h2>

      {proxies.loadError && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
          <span className="min-w-0 flex-1">{proxies.loadError}</span>
          <button type="button" className={btn.secondary} onClick={() => void proxies.retry()}>
            Retry
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor="deck-mj-params" className="text-sm text-muted">
          Midjourney parameters, added after every prompt.
        </label>
        <div className="flex items-center gap-2.5">
          <input
            id="deck-mj-params"
            value={params}
            onChange={(event) => setParams(event.target.value)}
            maxLength={200}
            aria-label="Midjourney parameters"
            placeholder="--style raw"
            className="min-h-9 w-full max-w-sm rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
          />
          <button type="button" className={btn.primary} disabled={!proxies.loaded || !dirty || saving} onClick={save}>
            Save
          </button>
          {savedMessage && !dirty && <span className="text-sm text-muted">{savedMessage}</span>}
        </div>
      </div>

      <section aria-label="Deck art memory" className="flex flex-col gap-4 rounded-3xl border border-line p-5">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">What this deck remembers</h3>
          <p className="text-xs text-muted">Sent with every prompt for this deck, so fixes and decisions stick instead of being repeated.</p>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="deck-art-rules" className="text-sm text-muted">
            Standing rules, one per line
          </label>
          <textarea
            id="deck-art-rules"
            value={rules}
            onChange={(event) => setRules(event.target.value)}
            maxLength={12000}
            rows={8}
            placeholder={"Never add --v.\nLands use --ar 5:7.\nFilm characters keep their film look."}
            className="w-full rounded-2xl border border-line bg-surface px-4 py-3 text-[13px] leading-relaxed text-ink placeholder:text-muted focus:border-ink focus:outline-none"
          />
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              className={btn.primary}
              disabled={!proxies.loaded || !rulesDirty || memoryBusy}
              onClick={() =>
                void memoryCall(async () => {
                  await proxies.saveRules(rules);
                  setRulesMessage("Saved");
                })
              }
            >
              Save rules
            </button>
            {rulesMessage && !rulesDirty && <span className="text-sm text-muted">{rulesMessage}</span>}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-sm text-muted">Lessons from earlier renders</span>
          {proxies.memory.lessons.length > 0 ? (
            <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line">
              {proxies.memory.lessons.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <span className="min-w-0">{item.lesson}</span>
                  <button
                    type="button"
                    className={btn.quiet}
                    disabled={memoryBusy}
                    aria-label={`Remove lesson: ${item.lesson}`}
                    onClick={() => void memoryCall(() => proxies.deleteLesson(item.id))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">None yet. After a refine that fixes a render, the card panel offers to save the fix here.</p>
          )}
          <div className="flex gap-2.5">
            <input
              value={lesson}
              onChange={(event) => setLesson(event.target.value)}
              maxLength={400}
              aria-label="New lesson"
              placeholder="Negation draws the thing: put removed items in --no"
              className="min-h-9 w-full rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
            />
            <button
              type="button"
              className={btn.secondary}
              disabled={!proxies.loaded || memoryBusy || !lesson.trim()}
              onClick={() =>
                void memoryCall(async () => {
                  await proxies.addLesson(lesson.trim());
                  setLesson("");
                })
              }
            >
              Add lesson
            </button>
          </div>
        </div>
        {proxies.memory.recurringReasons.length > 0 && (
          <div className="flex flex-col gap-2">
            <span className="text-sm text-muted">Reasons that keep coming back when you turn results down</span>
            <ul className="flex flex-wrap gap-2">
              {proxies.memory.recurringReasons.map((reason) => (
                <li key={reason}>
                  <button type="button" className={btn.secondary} onClick={() => setLesson(`${reason}: `)} title="Start a lesson from this reason">
                    {reason} → lesson
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-2">
          <span className="text-sm text-muted">Character library (locked designs, reused on every card that shows them)</span>
          {proxies.memory.characters.length > 0 ? (
            <ul className="flex flex-col divide-y divide-line rounded-2xl border border-line">
              {proxies.memory.characters.map((character) => (
                <li key={character.id} className="flex items-start justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <span className="min-w-0">
                    <span className="font-medium">{character.name}</span>
                    {character.race && <span className="ml-2 text-muted">{character.race}</span>}
                    <span className="line-clamp-2 text-muted">{character.design}</span>
                  </span>
                  <button
                    type="button"
                    className={btn.quiet}
                    disabled={memoryBusy}
                    aria-label={`Remove ${character.name} from the library`}
                    onClick={() => void memoryCall(() => proxies.deleteCharacter(character.id))}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted">Empty. In a card&rsquo;s panel, &ldquo;Save to character library&rdquo; locks the look of the character it shows.</p>
          )}
        </div>
        {memoryError && <p className="text-sm text-danger">{memoryError}</p>}
      </section>

      <div className="flex flex-wrap items-center gap-2.5">
        <select value={mode} onChange={(event) => setMode(event.target.value as ProxyMode)} aria-label="Mode for the selected cards" className="min-h-9 rounded-full border border-line bg-surface px-4 text-[13px] text-ink">
          <option value="NICKNAME">New nickname</option>
          <option value="RESKIN">Keep the name, new art</option>
        </select>
        <button type="button" className={btn.primary} disabled={!proxies.loaded || running || selected.size === 0} onClick={() => generateSelected([...selected])}>
          Generate {selected.size > 0 ? selected.size : ""} selected
        </button>
        <button type="button" className={btn.secondary} disabled={!proxies.loaded || running} onClick={() => setSelected(new Set(pending(cards.map((c) => proxyKey(c.cardId, c.copy)), proxies.treatments)))}>
          Select cards without a proxy
        </button>
        {running && (
          <>
            <progress value={progress.finished} max={progress.total} className="w-40" aria-label="Progress" />
            <span className="font-mono text-xs text-muted">
              {progress.finished} / {progress.total}
            </span>
            <button type="button" className={btn.quiet} onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </>
        )}
      </div>

      <ul className="flex flex-col divide-y divide-line rounded-3xl border border-line">
        {cards.map((card) => {
          const key = proxyKey(card.cardId, card.copy);
          const name = entryName(card.name, card.copy);
          const treatment = byCard.get(key);
          const failure = failures.get(key);
          return (
            <li key={key} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <input type="checkbox" aria-label={`Select ${name}`} checked={selected.has(key)} onChange={() => toggle(key)} disabled={running} />
              <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onOpen(key)}>
                {name}
                {treatment?.current?.nickname && <span className="ml-2 text-muted">→ {treatment.current.nickname}</span>}
              </button>
              {failure && <span className="truncate text-xs text-danger" title={failure}>{failure}</span>}
              {treatment?.confirmed && <span className="shrink-0 font-mono text-xs text-add-text">approved</span>}
              <span className="shrink-0 font-mono text-xs text-muted">{treatment ? (treatment.mode === "NICKNAME" ? "nickname" : "reskin") : "none"}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
