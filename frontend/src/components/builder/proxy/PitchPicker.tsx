"use client";

import { useState } from "react";
import type { ProxyPitches } from "@/lib/types";
import { btn } from "@/lib/ui";

interface Props {
  pitches: ProxyPitches;
  busy: boolean;
  onPick: (pitch: string) => void;
  onClose: () => void;
}

/** The three stagings from the concept pass. Edit one if you like, then have the prompt written from it. */
export function PitchPicker({ pitches, busy, onPick, onClose }: Props) {
  const [texts, setTexts] = useState(pitches.pitches);
  return (
    <section aria-label="Pitches" className="flex flex-col gap-3 rounded-3xl border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">Pick a staging</h3>
          {pitches.subject && <p className="text-xs text-muted">Subject: {pitches.subject}</p>}
          {pitches.moment && <p className="text-xs text-muted">Moment: {pitches.moment}</p>}
        </div>
        <button type="button" className={btn.quiet} onClick={onClose}>
          Close
        </button>
      </div>
      <ol className="flex flex-col gap-2.5">
        {texts.map((text, index) => (
          <li key={index} className="flex flex-col gap-2 rounded-2xl border border-line bg-bg p-3">
            <textarea
              value={text}
              onChange={(event) => setTexts((all) => all.map((t, i) => (i === index ? event.target.value : t)))}
              maxLength={3000}
              rows={4}
              aria-label={`Pitch ${index + 1}`}
              className="w-full resize-y bg-transparent text-[13px] leading-relaxed text-ink focus:outline-none"
            />
            <button type="button" className={`${btn.secondary} self-start`} disabled={busy || !text.trim()} onClick={() => onPick(text.trim())}>
              {busy ? "Working…" : "Write this one"}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
