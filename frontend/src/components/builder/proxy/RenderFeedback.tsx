"use client";

import { useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import type { ProxyRenderReply } from "@/lib/types";
import { btn } from "@/lib/ui";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

interface Props {
  disabled: boolean;
  onJudge: (mediaType: string, data: string) => Promise<ProxyRenderReply>;
  onSaveLesson: (lesson: string) => Promise<void>;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Drop in the Midjourney render: the engine looks at it next to the prompt, names what went wrong and fixes the prompt. */
export function RenderFeedback({ disabled, onJudge, onSaveLesson }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState<ProxyRenderReply | null>(null);
  const [lesson, setLesson] = useState("");
  const [saved, setSaved] = useState(false);

  async function judge(file: File) {
    setError(null);
    setReply(null);
    setSaved(false);
    if (!TYPES.includes(file.type)) return setError("Use a PNG, JPEG, WebP or GIF image.");
    if (file.size > MAX_BYTES) return setError("The image must be at most 10 MB.");
    setBusy(true);
    try {
      const result = await onJudge(file.type, await readAsBase64(file));
      setReply(result);
      setLesson(result.lesson);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not judge the render. Try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <section aria-label="Render feedback" className="flex flex-col gap-2.5 rounded-3xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col">
          <h3 className="text-sm font-medium">Render feedback</h3>
          <span className="text-xs text-muted">Drop in what Midjourney made from this prompt. The engine says what went wrong and fixes the prompt.</span>
        </div>
        <input
          ref={input}
          type="file"
          accept={TYPES.join(",")}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void judge(file);
          }}
        />
        <button type="button" className={btn.secondary} disabled={disabled || busy} onClick={() => input.current?.click()}>
          {busy ? "Looking at it…" : "Upload render"}
        </button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      {reply && (
        <div className="flex flex-col gap-2 text-sm">
          {reply.diagnosis.length > 0 ? (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {reply.diagnosis.map((cause, index) => (
                <li key={index}>{cause}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted">No clear cause named.</p>
          )}
          <p className="text-xs text-muted">The fixed prompt is now the current one.</p>
          {reply.lesson && !saved && (
            <div className="flex gap-2">
              <input
                value={lesson}
                onChange={(event) => setLesson(event.target.value)}
                maxLength={400}
                aria-label="Lesson from the render"
                className="min-h-9 w-full rounded-full border border-line bg-surface px-4 text-[13px] text-ink focus:border-ink focus:outline-none"
              />
              <button
                type="button"
                className={btn.secondary}
                disabled={!lesson.trim()}
                onClick={async () => {
                  await onSaveLesson(lesson.trim());
                  setSaved(true);
                }}
              >
                Save lesson
              </button>
            </div>
          )}
          {saved && <p className="text-xs text-muted">Lesson saved for the whole deck.</p>}
        </div>
      )}
    </section>
  );
}
