"use client";

import { useState } from "react";
import { PROXY_PART_NAMES, type ProxyPartName, type ProxyParts } from "@/lib/types";
import { btn } from "@/lib/ui";

interface Props {
  parts: ProxyParts;
  busy: boolean;
  /** Saves the edited parts as the new prompt. No model call. */
  onSave: (parts: ProxyParts) => Promise<void>;
  /** Has the model rewrite one part by an instruction, keeping the others. */
  onRewrite: (part: ProxyPartName, instruction: string) => Promise<void>;
}

const LABELS: Record<ProxyPartName, string> = {
  design: "Design",
  pose: "Pose",
  setting: "Setting",
  light: "Light",
  palette: "Palette",
  camera: "Camera and framing",
};

/** The prompt as editable parts: change one part by hand or by instruction while the rest stays as it is. */
export function PromptParts({ parts, busy, onSave, onRewrite }: Props) {
  const [draft, setDraft] = useState<ProxyParts>(parts);
  const [asking, setAsking] = useState<ProxyPartName | null>(null);
  const [instruction, setInstruction] = useState("");
  const dirty = PROXY_PART_NAMES.some((name) => draft[name] !== parts[name]);

  return (
    <section aria-label="Prompt parts" className="flex flex-col gap-2.5">
      {PROXY_PART_NAMES.map((name) => (
        <div key={name} className="flex flex-col gap-1.5 rounded-2xl border border-line px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs uppercase text-muted">{LABELS[name]}</span>
            <button
              type="button"
              className="text-xs text-muted underline hover:text-ink"
              disabled={busy}
              onClick={() => {
                setAsking(asking === name ? null : name);
                setInstruction("");
              }}
            >
              {asking === name ? "Cancel" : "Rewrite with AI"}
            </button>
          </div>
          <textarea
            value={draft[name]}
            onChange={(event) => setDraft((all) => ({ ...all, [name]: event.target.value }))}
            rows={name === "design" ? 4 : 2}
            maxLength={4000}
            aria-label={LABELS[name]}
            className="w-full resize-y bg-transparent text-[13px] leading-relaxed text-ink focus:outline-none"
          />
          {asking === name && (
            <div className="flex gap-2">
              <input
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                maxLength={1000}
                placeholder={`How should the ${LABELS[name].toLowerCase()} change?`}
                aria-label={`Instruction for the ${LABELS[name].toLowerCase()}`}
                className="min-h-9 w-full rounded-full border border-line bg-surface px-4 text-[13px] text-ink placeholder:text-muted focus:border-ink focus:outline-none"
              />
              <button
                type="button"
                className={btn.secondary}
                disabled={busy || !instruction.trim() || dirty}
                title={dirty ? "Save or undo your own edits first" : undefined}
                onClick={async () => {
                  await onRewrite(name, instruction.trim());
                  setAsking(null);
                }}
              >
                Rewrite
              </button>
            </div>
          )}
        </div>
      ))}
      <div className="flex gap-2.5">
        <button type="button" className={btn.primary} disabled={busy || !dirty} onClick={() => void onSave(draft)}>
          Save edits
        </button>
        <button type="button" className={btn.quiet} disabled={busy || !dirty} onClick={() => setDraft(parts)}>
          Undo edits
        </button>
      </div>
    </section>
  );
}
