"use client";

import { copyQuery, parseProxyKey, proxyKey } from "./entries";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type {
  ArtMemory,
  DeckLore,
  ProxyChatTurn,
  ProxyDirection,
  ProxyGeneration,
  ProxyMode,
  ProxyParts,
  ProxyPartName,
  ProxyPitches,
  ProxyRenderReply,
  ProxyTreatment,
} from "./types";

/**
 * The address of one entry's proxy thread. key is the card id for a card's first entry and "cardId#2" for its
 * second (see proxyKey), so the panels can keep passing one string around.
 */
function threadUrl(deckId: string, key: string, action: string): string {
  const { cardId, copy } = parseProxyKey(key);
  return `/api/decks/${deckId}/proxies/${cardId}/${action}${copyQuery(copy)}`;
}

/** The proxy treatments and lore of one deck, with the calls that change them. */
export function useProxies(deckId: string) {
  const [treatments, setTreatments] = useState<ProxyTreatment[]>([]);
  const [lore, setLore] = useState<DeckLore>({ lore: null, mjParams: null });
  const [memory, setMemory] = useState<ArtMemory>({ rules: null, lessons: [], characters: [], recurringReasons: [] });
  /** True when the last load succeeded. Until then the lists may be stale or empty, so callers should not act on them. */
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const [list, text, remembered] = await Promise.all([
        api<ProxyTreatment[]>(`/api/decks/${deckId}/proxies`),
        api<DeckLore>(`/api/decks/${deckId}/lore`),
        api<ArtMemory>(`/api/decks/${deckId}/art-memory`),
      ]);
      setTreatments(list);
      setLore(text);
      setMemory(remembered);
      setLoaded(true);
      setLoadError(null);
    } catch (err) {
      setLoaded(false);
      setLoadError(err instanceof Error && err.message ? err.message : "Could not load the proxies.");
    }
  }, [deckId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const put = useCallback((next: ProxyTreatment) => {
    const same = (t: ProxyTreatment) => proxyKey(t.cardId, t.copy) === proxyKey(next.cardId, next.copy);
    setTreatments((previous) => (previous.some(same) ? previous.map((t) => (same(t) ? next : t)) : [...previous, next]));
  }, []);

  const generate = useCallback(
    async (
      key: string,
      mode: ProxyMode,
      instruction?: string,
      ignoreType?: boolean,
      ignoreRulesText?: boolean,
      loreOnly?: boolean,
      tier?: string,
      ignoreLore?: boolean,
      premise?: string,
      direction?: ProxyDirection,
      reason?: string,
    ) => {
      const next = await api<ProxyTreatment>(threadUrl(deckId, key, "generate"), {
        method: "POST",
        body: {
          mode,
          instruction: instruction || null,
          ignoreType: ignoreType ?? false,
          ignoreRulesText: ignoreRulesText ?? false,
          loreOnly: loreOnly ?? false,
          tier: tier || null,
          ignoreLore: ignoreLore ?? false,
          premise: (direction?.premise ?? premise)?.trim() || null,
          character: direction?.character?.trim() || null,
          race: direction?.race?.trim() || null,
          concept: direction?.concept?.trim() || null,
          reason: reason?.trim() || null,
          palette: direction?.palette?.length ? direction.palette : null,
          background: direction?.background || null,
        },
      });
      put(next);
      return next;
    },
    [deckId, put],
  );

  const history = useCallback((key: string) => api<ProxyGeneration[]>(threadUrl(deckId, key, "history")), [deckId]);

  /** A non-committing, free-form reply: discuss a direction before spending a generation on it. */
  const chat = useCallback(
    async (
      key: string,
      mode: ProxyMode,
      ignoreType: boolean,
      ignoreRulesText: boolean,
      messages: ProxyChatTurn[],
      loreOnly?: boolean,
      ignoreLore?: boolean,
    ) => {
      const { reply } = await api<{ reply: string }>(threadUrl(deckId, key, "chat"), {
        method: "POST",
        body: { mode, ignoreType, ignoreRulesText, loreOnly: loreOnly ?? false, messages, ignoreLore: ignoreLore ?? false },
      });
      return reply;
    },
    [deckId],
  );

  const choose = useCallback(
    async (key: string, generationId: string) => {
      const next = await api<ProxyTreatment>(threadUrl(deckId, key, "current"), { method: "PUT", body: { generationId } });
      put(next);
      return next;
    },
    [deckId, put],
  );

  const saveParams = useCallback(
    async (mjParams: string) => {
      const saved = await api<DeckLore>(`/api/decks/${deckId}/mj-params`, { method: "PUT", body: { mjParams } });
      setLore(saved);
    },
    [deckId],
  );

  /** Approves the card's current prompt as its design (or takes the approval back). Approved designs are reused on the deck's other cards. */
  const confirm = useCallback(
    async (key: string, confirmed: boolean) => {
      const next = await api<ProxyTreatment>(threadUrl(deckId, key, "confirmed"), { method: "PUT", body: { confirmed } });
      put(next);
      return next;
    },
    [deckId, put],
  );

  const saveRules = useCallback(
    async (rules: string) => {
      setMemory(await api<ArtMemory>(`/api/decks/${deckId}/art-memory/rules`, { method: "PUT", body: { rules } }));
    },
    [deckId],
  );

  const addLesson = useCallback(
    async (lesson: string) => {
      setMemory(await api<ArtMemory>(`/api/decks/${deckId}/art-memory/lessons`, { method: "POST", body: { lesson } }));
    },
    [deckId],
  );

  const deleteLesson = useCallback(
    async (lessonId: string) => {
      setMemory(await api<ArtMemory>(`/api/decks/${deckId}/art-memory/lessons/${lessonId}`, { method: "DELETE" }));
    },
    [deckId],
  );

  /** Three pitches to pick from before a prompt is written. Nothing is saved. */
  const pitches = useCallback(
    (
      key: string,
      mode: ProxyMode,
      options: { ignoreType: boolean; ignoreRulesText: boolean; loreOnly: boolean; ignoreLore: boolean; tier?: string; direction: ProxyDirection },
    ) =>
      api<ProxyPitches>(threadUrl(deckId, key, "pitches"), {
        method: "POST",
        body: {
          mode,
          ignoreType: options.ignoreType,
          ignoreRulesText: options.ignoreRulesText,
          loreOnly: options.loreOnly,
          ignoreLore: options.ignoreLore,
          tier: options.tier || null,
          premise: options.direction.premise?.trim() || null,
          character: options.direction.character?.trim() || null,
          race: options.direction.race?.trim() || null,
          palette: options.direction.palette?.length ? options.direction.palette : null,
          background: options.direction.background || null,
        },
      }),
    [deckId],
  );

  /** Saves the player's own edit of the prompt's parts as the new current prompt. No model call. */
  const editParts = useCallback(
    async (key: string, parts: ProxyParts) => {
      const next = await api<ProxyTreatment>(threadUrl(deckId, key, "parts"), { method: "PUT", body: { parts } });
      put(next);
      return next;
    },
    [deckId, put],
  );

  const rewritePart = useCallback(
    async (key: string, part: ProxyPartName, instruction: string) => {
      const next = await api<ProxyTreatment>(threadUrl(deckId, key, "rewrite"), { method: "POST", body: { part, instruction } });
      put(next);
      return next;
    },
    [deckId, put],
  );

  /** Sends the Midjourney render to be judged against the current prompt; the fixed prompt becomes current. */
  const render = useCallback(
    async (key: string, mediaType: string, data: string) => {
      const reply = await api<ProxyRenderReply>(threadUrl(deckId, key, "render"), { method: "POST", body: { mediaType, data } });
      put(reply.treatment);
      return reply;
    },
    [deckId, put],
  );

  const saveCharacter = useCallback(
    async (name: string, race: string | null, design: string) => {
      setMemory(await api<ArtMemory>(`/api/decks/${deckId}/art-memory/characters`, { method: "POST", body: { name, race, design } }));
    },
    [deckId],
  );

  const deleteCharacter = useCallback(
    async (characterId: string) => {
      setMemory(await api<ArtMemory>(`/api/decks/${deckId}/art-memory/characters/${characterId}`, { method: "DELETE" }));
    },
    [deckId],
  );

  return {
    treatments,
    lore,
    memory,
    loaded,
    loadError,
    retry: reload,
    generate,
    history,
    chat,
    choose,
    saveParams,
    confirm,
    saveRules,
    addLesson,
    deleteLesson,
    pitches,
    editParts,
    rewritePart,
    render,
    saveCharacter,
    deleteCharacter,
  };
}
