"use client";

import { proxyKey } from "@/lib/entries";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { ApiError } from "@/lib/api";
import { fullPrompt } from "@/lib/proxy";
import type { useProxies } from "@/lib/useProxies";
import type { LoreVerdict, ProxyChatTurn, ProxyGeneration, ProxyMode } from "@/lib/types";
import { useLore } from "@/lib/useLore";
import { tierOptions } from "@/lib/proxyTiers";
import { btn } from "@/lib/ui";
import type { ProxyPitches } from "@/lib/types";
import { CharacterPicker, raceFor } from "./proxy/CharacterPicker";
import { characterForRequest } from "@/lib/lotrCharacters";
import { PalettePicker } from "./proxy/PalettePicker";
import { PitchPicker } from "./proxy/PitchPicker";
import { PromptParts } from "./proxy/PromptParts";
import { RenderFeedback } from "./proxy/RenderFeedback";

/** One-click reasons for turning a result down. They go into the card's thread, so the next try knows what to avoid. */
const REASONS = ["Too generic", "Not dark enough", "Too film-like", "Wrong character", "Bad composition"];

type Proxies = ReturnType<typeof useProxies>;

interface Props {
  open: boolean;
  onClose: () => void;
  /** The entry's proxy key: the card id for a card's first entry, "cardId#2" for its second. */
  cardId: string | null;
  cardName: string;
  /** The card's existing art (custom or Scryfall), shown if the composited render 404s or hasn't been produced yet. */
  cardImage?: string;
  deckId: string;
  proxies: Proxies;
  onNotify: (message: string) => void;
}

/** One card's proxy: pick nickname or reskin, generate, refine, look back through earlier results, copy the prompt. */
export function ProxyPanel(props: Props) {
  return (
    <Dialog open={props.open && props.cardId !== null} onClose={props.onClose} label={`Proxy for ${props.cardName}`} size="md">
      {props.cardId && <Body key={props.cardId} {...props} cardId={props.cardId} />}
    </Dialog>
  );
}

/** The card's existing art (custom or Scryfall); there is no composited render anymore. */
function RenderImage({ cardName, cardImage }: { cardName: string; cardImage?: string }) {
  if (!cardImage) return null;
  return <Image src={cardImage} alt={`${cardName} card image`} fill sizes="160px" className="object-cover" />;
}

function Body({ cardId, cardName, cardImage, deckId, proxies, onNotify }: Props & { cardId: string }) {
  const treatment = proxies.treatments.find((t) => proxyKey(t.cardId, t.copy) === cardId) ?? null;
  const [mode, setMode] = useState<ProxyMode>(treatment?.mode ?? "NICKNAME");
  const [instruction, setInstruction] = useState("");
  /** What the player wants this card to show ("a dark Thranduil"). Sent with Generate and Generate again, not with a refine. */
  const [premise, setPremise] = useState("");
  const [race, setRace] = useState("");
  const [character, setCharacter] = useState("");
  const [palette, setPalette] = useState<string[]>([]);
  const [background, setBackground] = useState("");
  const [pitches, setPitches] = useState<ProxyPitches | null>(null);
  const [pitchBusy, setPitchBusy] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [partsOpen, setPartsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryName, setLibraryName] = useState("");
  const [libraryDesign, setLibraryDesign] = useState("");
  const [ignoreType, setIgnoreType] = useState(false);
  const [ignoreRulesText, setIgnoreRulesText] = useState(false);
  const [loreOnly, setLoreOnly] = useState(false);
  const [ignoreLore, setIgnoreLore] = useState(false);
  const [tier, setTier] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<ProxyGeneration[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ProxyChatTurn[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  /** The last refine instruction that produced a new result, offered as a lesson for the whole deck. */
  const [lessonDraft, setLessonDraft] = useState<string | null>(null);
  const [lessonBusy, setLessonBusy] = useState(false);
  const current = treatment?.current ?? null;
  const touchedMode = useRef(false);
  const lore = useLore(deckId);
  const tiers = tierOptions(lore.doc);
  const [verdict, setVerdict] = useState<LoreVerdict | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);

  // The saved mode arrives after the first render when the proxies load late. Follow it until the player picks one.
  useEffect(() => {
    if (treatment && !touchedMode.current) setMode(treatment.mode);
  }, [treatment?.mode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!treatment) return;
    let cancelled = false;
    proxies.history(cardId).then((list) => !cancelled && setHistory(list)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cardId, treatment?.currentGenerationId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** What the player asked the card to show: premise, character and race, and maybe a picked pitch. */
  function direction(concept?: string) {
    return {
      premise: premise.trim() || undefined,
      character: character ? characterForRequest(character) : undefined,
      race: raceFor(race, character, proxies.memory.characters),
      concept,
      palette,
      background: background || undefined,
    };
  }

  async function run(refine: boolean, extra: { reason?: string; concept?: string } = {}) {
    setBusy(true);
    setError(null);
    try {
      await proxies.generate(
        cardId,
        mode,
        refine ? instruction : undefined,
        ignoreType,
        ignoreRulesText,
        loreOnly,
        tier,
        ignoreLore,
        undefined,
        refine ? undefined : direction(extra.concept),
        extra.reason,
      );
      if (refine) {
        setLessonDraft(instruction.trim());
        setInstruction("");
      }
      if (extra.concept) setPitches(null);
      setReasonOpen(false);
      setReason("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not generate. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendChat() {
    const text = chatInput.trim();
    if (!text) return;
    const next = [...chatMessages, { role: "user", content: text } as ProxyChatTurn];
    setChatMessages(next);
    setChatInput("");
    setChatBusy(true);
    setChatError(null);
    try {
      const reply = await proxies.chat(cardId, mode, ignoreType, ignoreRulesText, next, loreOnly, ignoreLore);
      setChatMessages([...next, { role: "assistant", content: reply }]);
    } catch (err) {
      setChatError(err instanceof ApiError ? err.message : "Could not reach the model. Try again.");
    } finally {
      setChatBusy(false);
    }
  }

  /** Carries a chat message over as the refine instruction, then closes the chat so the player reviews it before committing. */
  function useAsInstruction(text: string) {
    setInstruction(text);
    setChatOpen(false);
  }

  async function choose(generationId: string) {
    setBusy(true);
    try {
      const next = await proxies.choose(cardId, generationId);
      touchedMode.current = false;
      setMode(next.mode);
    } catch {
      onNotify("Could not switch.");
    } finally {
      setBusy(false);
    }
  }

  async function suggestPitches() {
    setPitchBusy(true);
    setError(null);
    try {
      setPitches(await proxies.pitches(cardId, mode, { ignoreType, ignoreRulesText, loreOnly, ignoreLore, tier, direction: direction() }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not get pitches. Try again.");
    } finally {
      setPitchBusy(false);
    }
  }

  function openLibrary() {
    setLibraryName(character || current?.nickname?.split(",")[0]?.trim() || cardName);
    setLibraryDesign(current?.parts?.design || current?.prompt || "");
    setLibraryOpen(true);
  }

  async function saveToLibrary() {
    setBusy(true);
    try {
      await proxies.saveCharacter(libraryName.trim(), raceFor(race, character, proxies.memory.characters) ?? null, libraryDesign.trim());
      onNotify(`${libraryName.trim()} saved to the character library. Every card that shows them reuses this design.`);
      setLibraryOpen(false);
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : "Could not save the character.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!treatment) return;
    setBusy(true);
    try {
      const next = await proxies.confirm(cardId, !treatment.confirmed);
      onNotify(next.confirmed ? "Design approved. The deck's other cards will reuse it." : "Approval taken back.");
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : "Could not save the approval.");
    } finally {
      setBusy(false);
    }
  }

  async function saveLesson() {
    const text = lessonDraft?.trim();
    if (!text) return;
    setLessonBusy(true);
    try {
      await proxies.addLesson(text);
      setLessonDraft(null);
      onNotify("Lesson saved for the whole deck.");
    } catch (err) {
      onNotify(err instanceof ApiError ? err.message : "Could not save the lesson.");
    } finally {
      setLessonBusy(false);
    }
  }

  async function copy() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(fullPrompt(current.prompt, proxies.lore.mjParams));
      onNotify("Prompt copied");
    } catch {
      onNotify("Could not copy. Select the text and copy it by hand.");
    }
  }

  async function check() {
    setChecking(true);
    setCheckError(null);
    setVerdict(null);
    try {
      setVerdict(await lore.check(cardId));
    } catch (err) {
      setCheckError(err instanceof ApiError ? err.message : "Could not check.");
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="relative aspect-[488/680] w-40 overflow-hidden rounded-[18px] bg-surface">
        <RenderImage cardName={cardName} cardImage={cardImage} />
      </div>
      <h2 className="font-display text-[44px] leading-none">{current?.nickname ?? cardName}</h2>
      {current?.nickname && <p className="-mt-3 text-sm text-muted">Proxy for {cardName}</p>}
      <p className="text-xs text-muted">
        Your instructions, the deck&rsquo;s lore and this card&rsquo;s details are sent to Anthropic (Claude) to write the prompt.
        Do not include personal information. <a href="/privacy" className="underline underline-offset-2">Privacy</a>
      </p>

      <div role="group" aria-label="Mode" className="grid grid-cols-2 rounded-full border border-line p-1">
        {(["NICKNAME", "RESKIN"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => {
              touchedMode.current = true;
              setMode(m);
            }}
            className={`min-h-9 rounded-full text-[13px] [@media(pointer:coarse)]:min-h-11 ${mode === m ? "bg-ink text-bg" : "text-muted hover:text-ink"}`}
          >
            {m === "NICKNAME" ? "New nickname" : "Keep the name, new art"}
          </button>
        ))}
      </div>

      {tiers.length > 0 && (
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-muted">Tier</span>
          <select
            value={tier}
            onChange={(event) => setTier(event.target.value)}
            className="min-h-9 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink [@media(pointer:coarse)]:min-h-11"
          >
            <option value="">Let the lore decide</option>
            {tiers.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          role="switch"
          aria-checked={ignoreLore}
          onClick={() =>
            setIgnoreLore((on) => {
              const next = !on;
              if (next) setLoreOnly(false);
              return next;
            })
          }
          className="flex items-center justify-between gap-4 rounded-2xl border border-line px-4 py-3 text-left [@media(pointer:coarse)]:min-h-11"
        >
          <span className="flex flex-col">
            <span className="text-sm">No lore</span>
            <span className="text-xs text-muted">The deck's lore is not sent at all. The card stands alone, with no deck characters or places in the art.</span>
          </span>
          <span className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${ignoreLore ? "border-accent-text bg-accent" : "border-line bg-surface"}`}>
            <span className={`absolute top-0.5 size-3.5 rounded-full bg-ink transition-all ${ignoreLore ? "left-[18px]" : "left-0.5"}`} />
          </span>
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={loreOnly}
          disabled={ignoreLore}
          onClick={() =>
            setLoreOnly((on) => {
              const next = !on;
              if (next) setIgnoreLore(false);
              return next;
            })
          }
          className={`flex items-center justify-between gap-4 rounded-2xl border border-line px-4 py-3 text-left [@media(pointer:coarse)]:min-h-11 ${ignoreLore ? "opacity-50" : ""}`}
        >
          <span className="flex flex-col">
            <span className="text-sm">Lore and type only</span>
            <span className="text-xs text-muted">
              The model sees nothing of the card but its type (creature type for a creature, card type for anything else): no name, rules text, cost or
              colors.
            </span>
          </span>
          <span className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${loreOnly ? "border-accent-text bg-accent" : "border-line bg-surface"}`}>
            <span className={`absolute top-0.5 size-3.5 rounded-full bg-ink transition-all ${loreOnly ? "left-[18px]" : "left-0.5"}`} />
          </span>
        </button>
        <div className={`flex flex-col gap-1.5 ${loreOnly || ignoreLore ? "opacity-50" : ""}`}>
          <label className="flex items-center gap-2.5 text-sm text-muted">
            <input
              type="checkbox"
              checked={loreOnly || ignoreType}
              disabled={loreOnly}
              onChange={(event) => setIgnoreType(event.target.checked)}
              className="size-4 accent-accent-text"
            />
            Ignore this card&rsquo;s printed type and let the lore decide what it is
          </label>
          <label className="flex items-center gap-2.5 text-sm text-muted">
            <input
              type="checkbox"
              checked={loreOnly || ignoreRulesText}
              disabled={loreOnly}
              onChange={(event) => setIgnoreRulesText(event.target.checked)}
              className="size-4 accent-accent-text"
            />
            Ignore this card&rsquo;s rules text and focus on the lore and the type
          </label>
        </div>
      </div>

      <CharacterPicker
        race={race}
        character={character}
        library={proxies.memory.characters}
        onChange={(nextRace, nextCharacter) => {
          setRace(nextRace);
          setCharacter(nextCharacter);
        }}
      />

      <PalettePicker
        palette={palette}
        background={background}
        onChange={(nextPalette, nextBackground) => {
          setPalette(nextPalette);
          setBackground(nextBackground);
        }}
      />

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="text-muted">Premise (optional)</span>
        <input
          value={premise}
          onChange={(event) => setPremise(event.target.value)}
          maxLength={1000}
          placeholder="What should this card show? e.g. a dark Thranduil"
          aria-label="Premise"
          className="min-h-9 w-full rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
        />
        <span className="text-xs text-muted">
          Used by Suggest pitches, Generate and Generate again, with the character and colours above. The card&rsquo;s effect, the deck&rsquo;s rules and style still
          apply.
        </span>
      </label>

      {pitches && <PitchPicker key={pitches.pitches.join("|")} pitches={pitches} busy={busy} onPick={(pitch) => void run(false, { concept: pitch })} onClose={() => setPitches(null)} />}

      {current ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">
            {current.character.tier && <span className="mr-2 font-mono text-xs uppercase">{current.character.tier}</span>}
            {current.character.who}
          </p>
          <p className="whitespace-pre-wrap rounded-3xl border border-line bg-surface px-5 py-4 text-[15px] leading-relaxed">{fullPrompt(current.prompt, proxies.lore.mjParams)}</p>
          {current.parts && (
            <button type="button" className="self-start text-xs text-muted underline hover:text-ink" onClick={() => setPartsOpen((open) => !open)}>
              {partsOpen ? "Hide the parts" : "Edit in parts"}
            </button>
          )}
          {partsOpen && current.parts && (
            <PromptParts
              key={current.id}
              parts={current.parts}
              busy={busy}
              onSave={async (parts) => {
                setBusy(true);
                try {
                  await proxies.editParts(cardId, parts);
                  onNotify("Edit saved as the current prompt.");
                } catch (err) {
                  onNotify(err instanceof ApiError ? err.message : "Could not save the edit.");
                } finally {
                  setBusy(false);
                }
              }}
              onRewrite={async (part, text) => {
                setBusy(true);
                try {
                  await proxies.rewritePart(cardId, part, text);
                } catch (err) {
                  onNotify(err instanceof ApiError ? err.message : "Could not rewrite that part.");
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}
          <div className="flex flex-wrap gap-2.5">
            <button type="button" className={btn.primary} onClick={copy}>
              Copy prompt
            </button>
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => setReasonOpen((open) => !open)}>
              {busy ? "Working…" : "Generate again"}
            </button>
            <button type="button" className={btn.secondary} disabled={busy || pitchBusy} onClick={() => void suggestPitches()}>
              {pitchBusy ? "Thinking…" : "Suggest pitches"}
            </button>
            <button
              type="button"
              aria-pressed={treatment?.confirmed ?? false}
              className={treatment?.confirmed ? btn.primary : btn.secondary}
              disabled={busy}
              onClick={() => void approve()}
              title="Approve this prompt once the render works. The deck's other cards will reuse this design when the same subject appears."
            >
              {treatment?.confirmed ? "Approved" : "Approve design"}
            </button>
            <button type="button" className={btn.quiet} disabled={busy} onClick={openLibrary} title="Lock this character's design for every card that shows them">
              Save to character library
            </button>
          </div>
          {reasonOpen && (
            <div className="flex flex-col gap-2.5 rounded-3xl border border-line bg-surface p-4">
              <p className="text-sm">What was wrong with this one? The next try will avoid it.</p>
              <div className="flex flex-wrap gap-2">
                {REASONS.map((label) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={reason === label}
                    className={reason === label ? btn.primary : btn.secondary}
                    onClick={() => setReason(reason === label ? "" : label)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input
                value={REASONS.includes(reason) ? "" : reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={600}
                placeholder="Or say it in your own words"
                aria-label="Reason"
                className="min-h-9 w-full rounded-full border border-line bg-bg px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none"
              />
              <div className="flex gap-2.5">
                <button type="button" className={btn.primary} disabled={busy} onClick={() => void run(false, { reason: reason.trim() || undefined })}>
                  {busy ? "Working…" : "Generate again"}
                </button>
                <button type="button" className={btn.quiet} onClick={() => setReasonOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {libraryOpen && (
            <div className="flex flex-col gap-2.5 rounded-3xl border border-line bg-surface p-4">
              <p className="text-sm">Lock this character&rsquo;s look. Every card that shows them will reuse this design word for word.</p>
              <input
                value={libraryName}
                onChange={(event) => setLibraryName(event.target.value)}
                maxLength={120}
                aria-label="Character name"
                className="min-h-9 w-full rounded-full border border-line bg-bg px-4 text-[13px] text-ink focus:border-ink focus:outline-none"
              />
              <textarea
                value={libraryDesign}
                onChange={(event) => setLibraryDesign(event.target.value)}
                maxLength={4000}
                rows={5}
                aria-label="Locked design"
                className="w-full rounded-2xl border border-line bg-bg px-4 py-3 text-[13px] leading-relaxed text-ink focus:border-ink focus:outline-none"
              />
              <div className="flex gap-2.5">
                <button type="button" className={btn.primary} disabled={busy || !libraryName.trim() || !libraryDesign.trim()} onClick={() => void saveToLibrary()}>
                  Save character
                </button>
                <button type="button" className={btn.quiet} onClick={() => setLibraryOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          <RenderFeedback
            disabled={busy}
            onJudge={(mediaType, data) => proxies.render(cardId, mediaType, data)}
            onSaveLesson={(text) => proxies.addLesson(text)}
          />
          {lessonDraft !== null && (
            <div className="flex flex-col gap-2 rounded-3xl border border-line bg-surface p-4">
              <p className="text-sm">Did that fix work? Save it as a lesson and every later prompt for this deck will apply it.</p>
              <div className="flex gap-2.5">
                <input
                  value={lessonDraft}
                  onChange={(event) => setLessonDraft(event.target.value)}
                  maxLength={400}
                  aria-label="Lesson"
                  placeholder="Too gigantic: state that he is human-sized"
                  className="min-h-9 w-full rounded-full border border-line bg-bg px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
                />
                <button type="button" className={btn.secondary} disabled={lessonBusy || !lessonDraft.trim()} onClick={() => void saveLesson()}>
                  Save lesson
                </button>
                <button type="button" className={btn.quiet} onClick={() => setLessonDraft(null)}>
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {chatOpen ? (
            <div className="flex flex-col gap-2.5 rounded-3xl border border-line bg-surface p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-medium">Discuss before committing</h3>
                <button type="button" className={btn.quiet} onClick={() => setChatOpen(false)}>
                  Close
                </button>
              </div>
              {chatMessages.length > 0 && (
                <ul className="flex max-h-64 flex-col gap-2 overflow-auto">
                  {chatMessages.map((message, index) => (
                    <li
                      key={index}
                      className={`rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed ${message.role === "user" ? "bg-ink text-bg" : "border border-line bg-bg"}`}
                    >
                      <p className="whitespace-pre-wrap">{message.content}</p>
                      {message.role === "assistant" && (
                        <button type="button" className="mt-1.5 text-xs text-muted underline hover:text-ink" onClick={() => useAsInstruction(message.content)}>
                          Use as refine instruction
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {chatError && <p className="text-xs text-danger">{chatError}</p>}
              <div className="flex gap-2.5">
                <input
                  value={chatInput}
                  onChange={(event) => setChatInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !chatBusy) {
                      event.preventDefault();
                      void sendChat();
                    }
                  }}
                  maxLength={8000}
                  placeholder="Ask about ideas before committing to a change…"
                  aria-label="Chat message"
                  className="min-h-9 w-full rounded-full border border-line bg-bg px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
                />
                <button type="button" className={btn.secondary} disabled={chatBusy || !chatInput.trim()} onClick={() => void sendChat()}>
                  {chatBusy ? "…" : "Send"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2.5">
              <input
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                maxLength={4000}
                placeholder="Refine: make the armor darker"
                aria-label="Refine instruction"
                className="min-h-9 w-full rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none [@media(pointer:coarse)]:min-h-11"
              />
              <button type="button" className={btn.secondary} disabled={busy || !instruction.trim()} onClick={() => run(true)}>
                Refine
              </button>
              <button type="button" className={btn.quiet} onClick={() => setChatOpen(true)} title="Discuss ideas with the AI before committing a refinement">
                Discuss first
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className={btn.large.primary} disabled={busy} onClick={() => run(false)}>
            {busy ? "Working…" : "Generate"}
          </button>
          <button type="button" className={btn.large.secondary} disabled={busy || pitchBusy} onClick={() => void suggestPitches()}>
            {pitchBusy ? "Thinking…" : "Suggest pitches first"}
          </button>
        </div>
      )}

      <div className="flex items-center gap-2.5">
        <button type="button" className={btn.secondary} disabled={checking} onClick={() => void check()}>
          {checking ? "Checking…" : "Check against lore"}
        </button>
        {checkError && <span className="text-sm text-danger">{checkError}</span>}
      </div>
      {verdict && (
        <div
          role="status"
          className={`flex flex-col gap-2 rounded-3xl border px-5 py-4 text-sm ${verdict.fits ? "border-add-line bg-add-bg text-add-text" : "border-danger-line bg-danger/10 text-ink"}`}
        >
          <span className="font-medium">{verdict.fits ? "Fits the locked lore." : "Breaks the locked lore:"}</span>
          {verdict.problems.map((problem, index) => (
            <span key={index}>
              {problem.rule && <span className="mr-2 font-mono text-xs uppercase">{problem.rule}</span>}
              {problem.message}
            </span>
          ))}
        </div>
      )}

      {proxies.lore.lore === null && <p className="text-sm text-muted">This deck has no lore yet, so results will be generic. Add it under Lore.</p>}
      {error && (
        <p role="alert" className="rounded-2xl border border-danger-line bg-danger/10 px-4 py-3 text-sm text-ink">
          {error}
        </p>
      )}

      {history.length > 1 && (
        <section aria-label="History" className="flex flex-col gap-2">
          <h3 className="text-sm text-muted">Earlier results</h3>
          <ul className="flex max-h-56 flex-col gap-2 overflow-auto">
            {history.map((g) => (
              <li key={g.id} className="flex items-start justify-between gap-3 rounded-2xl border border-line px-4 py-3 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{g.nickname ?? cardName}</span>
                  <span className="line-clamp-2 text-muted">{g.instruction ? `${g.instruction}: ` : ""}{g.prompt}</span>
                </span>
                {g.id === treatment?.currentGenerationId ? (
                  <span className="shrink-0 font-mono text-xs text-muted">current</span>
                ) : (
                  <button type="button" className={btn.quiet} disabled={busy} onClick={() => choose(g.id)}>
                    Use this
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
