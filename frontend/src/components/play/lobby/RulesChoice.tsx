"use client";

import { RULE_LEVELS, type RuleLevel } from "@/lib/play/lobby";
import { RULES_COPY } from "@/lib/play/lobbyCopy";

/**
 * The table's rule level for actions by hand. The host picks one of three, each with its one sentence; everyone else
 * sees the same three with the chosen one marked, and nobody can change it once the game has started.
 */
export function RulesChoice({ level, canChange, busy, onChange }: { level: RuleLevel; canChange: boolean; busy: boolean; onChange: (level: RuleLevel) => void }) {
  return (
    <section className="mb-10" aria-labelledby="rules-title">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-4">
        <h2 id="rules-title" className="font-display text-[44px] leading-none">
          {RULES_COPY.title}
        </h2>
        <p id="rules-hint" className="text-[15px] text-muted">
          {canChange ? RULES_COPY.hostHint : RULES_COPY.guestHint}
        </p>
      </div>
      <div role="radiogroup" aria-labelledby="rules-title" aria-describedby="rules-hint" className="grid grid-cols-1 gap-px overflow-hidden rounded-card border border-line bg-line md:grid-cols-3">
        {RULE_LEVELS.map((one) => {
          const chosen = one === level;
          const words = RULES_COPY.levels[one];
          return (
            <button
              key={one}
              type="button"
              role="radio"
              aria-checked={chosen}
              // A guest's view: the choices are there to read, only the host's control moves them.
              disabled={!canChange || busy}
              onClick={() => {
                if (!chosen) onChange(one);
              }}
              className={`group flex min-h-[44px] flex-col items-start gap-2 bg-bg p-5 text-left transition-colors duration-200 motion-reduce:transition-none disabled:cursor-default ${
                chosen ? "shadow-[inset_0_2px_0_var(--accent-text)]" : canChange ? "hover:bg-surface" : ""
              } focus-visible:relative focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-text`}
            >
              <span className="flex w-full items-center justify-between gap-3">
                <span className={`text-[20px] leading-tight font-semibold ${chosen ? "text-accent-text" : canChange ? "text-ink" : "text-muted"}`}>{words.name}</span>
                <span
                  aria-hidden
                  className={`inline-block size-3.5 shrink-0 rounded-full border ${chosen ? "border-accent-text bg-accent-text shadow-[inset_0_0_0_3px_var(--bg)]" : "border-line"}`}
                />
              </span>
              <span className={`text-[15px] leading-relaxed ${chosen ? "text-ink" : "text-muted"}`}>{words.text}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** For a lobby past its start: the level it was played at, as a line. */
export function RulesLine({ level }: { level: RuleLevel }) {
  const words = RULES_COPY.levels[level];
  return (
    <p className="pb-8 text-[15px] text-muted">
      <span className="text-ink">
        {RULES_COPY.title}: {words.name}.
      </span>{" "}
      {words.text}
    </p>
  );
}
