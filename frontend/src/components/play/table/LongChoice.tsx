"use client";

import { useMemo, useState } from "react";
import { cleanLabel } from "@/lib/play/flow";
import { plainLabel, searchOptions, splitChoice, type ChoiceOption } from "@/lib/play/longChoice";
import type { Prompt, Seat } from "@/lib/play/protocol";

/**
 * A long choice (a creature type, a card name): the player's own types first, in a short group, then a search over
 * the whole list, which is written out when searched or asked for (or when there is no short group). No numbers: the list is not in the engine's order, and a digit typed goes to the search.
 */
export function LongChoice({ prompt, seat, chosen, onOption, optionClass, listClass }: { prompt: Extract<Prompt, { kind: "choice" }>; seat: Seat | null | undefined; chosen: readonly string[]; onOption: (key: string) => void; optionClass: string; listClass: string }) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const { yours, label } = useMemo(() => splitChoice(prompt.options, seat, prompt.text, prompt.suggested), [prompt.options, seat, prompt.text, prompt.suggested]);
  const found = useMemo(() => searchOptions(prompt.options, query), [prompt.options, query]);
  const listed = query.trim() !== "" || all || yours.length === 0;
  const row = (option: ChoiceOption, own = false) => {
    const on = chosen.includes(option.key);
    return (
      <li key={option.key}>
        <button type="button" className={optionClass} aria-pressed={prompt.max === 1 ? undefined : on} data-on={on || undefined} onClick={() => onOption(option.key)}>
          <span className="min-w-0 flex-1 text-left">{cleanLabel(own ? plainLabel(option.label) : option.label)}</span>
        </button>
      </li>
    );
  };
  return (
    <div className="pa-long">
      {yours.length > 0 && !query && (
        <>
          <p className="play-caps pa-long-head">{label}</p>
          <ul className={listClass}>{yours.slice(0, 8).map((option) => row(option, true))}</ul>
        </>
      )}
      <label className="pa-long-search">
        <span className="play-caps pa-long-head">{`All ${prompt.options.length}`}</span>
        <input type="search" className="pa-search" value={query} placeholder="Search" aria-label={`Search all ${prompt.options.length}`} autoComplete="off" spellCheck={false} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {listed ? (
        <ul className={`${listClass} pa-long-all`}>
          {found.map((option) => row(option))}
          {found.length === 0 && <li className="pa-long-none">{`Nothing called "${query.trim()}"`}</li>}
        </ul>
      ) : (
        <button type="button" className={optionClass} onClick={() => setAll(true)}>
          {`Show all ${prompt.options.length}`}
        </button>
      )}
    </div>
  );
}
