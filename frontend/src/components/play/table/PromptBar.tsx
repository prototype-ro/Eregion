"use client";

import { CaretDownIcon, CaretUpIcon, MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { ManaCost } from "@/components/Mana";
import { t } from "@/lib/play/copy";
import type { Answer, GameObject, PassUntil, Prompt } from "@/lib/play/protocol";
import { answerFor, moveInOrder, type Selection } from "@/lib/play/selection";
import { btn, stdIcon } from "@/lib/ui";
import { CardPicture } from "./CardPanel";

interface Props {
  prompt: Prompt | null;
  selection: Selection;
  change: (patch: Partial<Selection>) => void;
  answer: (answer: Answer) => void;
  cancel: () => void;
  /** The name of an object or a seat. */
  label: (id: string) => string;
  /** Ids from the prompt that are not on the table to be tapped, so they need a button here. */
  offTable: string[];
  pick: (id: string) => void;
  error: string | null;
  /** What to say while nothing is asked. */
  waiting: string;
  /** How many things can be played right now, for the priority prompt. */
  playable: number;
  /** The card a prompt is about, when there is one, shown beside its text. */
  source?: GameObject | null;
  /** A short word for what the source is doing, such as Spell or Trigger. */
  sourceTag?: string | null;
  /** An answer was sent and the next prompt has not arrived yet: the bar stays in place, inert. */
  busy?: boolean;
  /** The solid pass button's wording for this question and phase. */
  passLabel?: string;
  /** Pause auto pass rather than let it pass for the player. Absent when auto pass is already off. */
  onHold?: (() => void) | null;
}

/** The long passes, in the order they are offered. Short enough for a row on a phone. */
const PASS_LABELS: Record<PassUntil, string> = {
  nextStep: "Next step",
  stackEmpty: t("prompt.priority.passUntilStackEmpty"),
  endOfTurn: t("prompt.priority.passToEndOfTurn"),
  myTurn: t("prompt.priority.passToMyTurn"),
};
const PASS_ORDER: PassUntil[] = ["stackEmpty", "endOfTurn", "myTurn"];

const chip = (on: boolean) =>
  `${btn.secondary} ${on ? "!border-ink !bg-[color-mix(in_srgb,var(--accent)_70%,var(--bg))] !text-on-accent" : ""}`;

function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (value: number) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" className={stdIcon("md", "secondary")} disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`Less ${label}`}>
        <MinusIcon size={14} />
      </button>
      <span className="min-w-9 text-center font-mono text-[20px]" aria-live="polite">
        {value}
      </span>
      <button type="button" className={stdIcon("md", "secondary")} disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`More ${label}`}>
        <PlusIcon size={14} />
      </button>
    </span>
  );
}

/**
 * The one place a prompt is answered from. Cards are chosen on the table; everything else (and every confirm) is a
 * button here, large enough for a thumb. Passing priority is always the solid button on the right.
 */
export function PromptBar({ prompt, selection, change, answer, cancel, label, offTable, pick, error, waiting, playable, source, sourceTag, busy, passLabel, onHold }: Props) {
  const ready = prompt ? answerFor(prompt, selection) : null;
  const confirm = (text: string) => (
    <button type="button" className={btn.primary} disabled={!ready} onClick={() => ready && answer(ready)}>
      {text}
    </button>
  );
  // Cancel is offered only where the engine says backing out costs nothing.
  const back = prompt?.cancellable ? (
    <button type="button" className={btn.quiet} onClick={cancel}>
      {t("prompt.cancel")}
    </button>
  ) : null;

  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  let hint: string | null = null;

  if (prompt) {
    switch (prompt.kind) {
      case "priority":
        hint = playable > 0 ? `${playable} you can play are lit on the table.` : "Nothing to play right now.";
        actions = (
          <>
            {onHold && (
              <button type="button" className={btn.secondary} onClick={onHold}>
                {t("prompt.priority.holdPriority")}
              </button>
            )}
            <button type="button" className={btn.primary} onClick={() => answer({ kind: "pass" })}>
              {passLabel ?? t("prompt.priority.pass")}
            </button>
          </>
        );
        // The engine asks for priority very often: the long passes sit right under Pass, one tap each.
        if (PASS_ORDER.some((until) => prompt.passUntil.includes(until))) {
          body = (
            <div className="-mx-1 flex flex-nowrap items-center gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>*]:flex-none" role="group" aria-label="Pass until">
              <span className="text-[12px] text-muted max-sm:hidden">Pass until</span>
              {PASS_ORDER.filter((until) => prompt.passUntil.includes(until)).map((until) => (
                <button key={until} type="button" className={`${btn.secondary} max-sm:!px-3.5`} aria-label={`Pass until: ${PASS_LABELS[until]}`} onClick={() => answer({ kind: "pass", until })}>
                  {PASS_LABELS[until]}
                </button>
              ))}
            </div>
          );
        }
        break;
      case "mulligan":
        hint = `${prompt.handSize} cards in hand.`;
        actions = (
          <>
            <button type="button" className={btn.secondary} onClick={() => answer({ kind: "mulligan", keep: false })}>
              {t("prompt.mulligan.mulligan")}
            </button>
            <button type="button" className={btn.primary} onClick={() => answer({ kind: "mulligan", keep: true })}>
              {t("prompt.mulligan.keep")}
            </button>
          </>
        );
        break;
      case "yesNo":
        actions = (
          <>
            <button type="button" className={btn.secondary} onClick={() => answer({ kind: "yesNo", value: false })}>
              {prompt.no}
            </button>
            <button type="button" className={btn.primary} onClick={() => answer({ kind: "yesNo", value: true })}>
              {prompt.yes}
            </button>
          </>
        );
        break;
      case "choice": {
        const single = prompt.min === 1 && prompt.max === 1;
        body = (
          <ul className="flex flex-col gap-2">
            {prompt.options.map((option) => {
              const on = selection.keys.includes(option.key);
              return (
                <li key={option.key}>
                  <button
                    type="button"
                    aria-pressed={on}
                    className={`w-full rounded-2xl border px-4 py-2.5 text-left text-[14px] leading-snug outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text [@media(pointer:coarse)]:py-3 ${on ? "border-ink bg-[color-mix(in_srgb,var(--accent)_70%,var(--bg))]" : "border-line bg-[color-mix(in_srgb,var(--text)_6%,var(--bg))] hover:border-[color-mix(in_srgb,var(--text)_34%,var(--bg))]"}`}
                    onClick={() => {
                      if (single) answer({ kind: "choice", keys: [option.key] });
                      else change({ keys: on ? selection.keys.filter((key) => key !== option.key) : selection.keys.length < prompt.max ? [...selection.keys, option.key] : selection.keys });
                    }}
                  >
                    {option.label}
                  </button>
                </li>
              );
            })}
          </ul>
        );
        if (!single) hint = prompt.min === prompt.max ? `Choose ${prompt.min}.` : `Choose ${prompt.min} to ${prompt.max}.`;
        actions = (
          <>
            {back}
            {!single && confirm(t("prompt.pick.confirm"))}
          </>
        );
        break;
      }
      case "number":
        body = (
          <div className="flex flex-wrap items-center gap-3">
            <Stepper value={selection.value} min={prompt.min} max={prompt.max} onChange={(value) => change({ value })} label="" />
            <button type="button" className={btn.quiet} onClick={() => change({ value: prompt.max })}>
              Most: <span className="font-mono">{prompt.max}</span>
            </button>
          </div>
        );
        actions = (
          <>
            {back}
            {confirm(t("prompt.pick.confirm"))}
          </>
        );
        break;
      case "pick": {
        const need = prompt.min === prompt.max ? `${prompt.min}` : `${prompt.min} to ${prompt.max}`;
        hint = `Chosen ${selection.picks.length} of ${need}.${prompt.shown.length > 0 ? " Choose from the cards shown." : prompt.objects.length > offTable.length ? " Tap what is lit." : ""}`;
        const buttons = [...prompt.seats, ...offTable];
        body =
          buttons.length > 0 ? (
            <div className="-mx-1 flex flex-nowrap gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>*]:flex-none">
              {buttons.map((id) => (
                <button key={id} type="button" aria-pressed={selection.picks.includes(id)} className={chip(selection.picks.includes(id))} onClick={() => pick(id)}>
                  {label(id)}
                </button>
              ))}
            </div>
          ) : null;
        actions = (
          <>
            {back}
            {confirm(selection.picks.length === 0 && prompt.optional ? "Choose none" : "Confirm")}
          </>
        );
        break;
      }
      case "mana":
        body = (
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 text-[13px] text-muted">
              Left to pay <ManaCost cost={prompt.cost} className="text-[18px]" />
            </span>
            {prompt.pool.map((color) => (
              <button key={color} type="button" className={btn.secondary} onClick={() => answer({ kind: "mana", pool: color })} aria-label={`Spend ${color} from your pool`}>
                <i className={`ms ms-cost ms-${color.toLowerCase()}`} aria-hidden /> from pool
              </button>
            ))}
          </div>
        );
        hint = prompt.payable.length > 0 ? "Tap a lit source on the table." : prompt.pool.length > 0 ? "Spend from your pool." : "Nothing left that can pay.";
        actions = (
          <>
            {back}
            <button type="button" className={btn.primary} onClick={() => answer({ kind: "mana", done: true })}>
              {t("prompt.mana.payAuto")}
            </button>
          </>
        );
        break;
      case "attackers": {
        const count = Object.keys(selection.attacks).length;
        body = (
          <div className="-mx-1 flex flex-nowrap items-center gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>*]:flex-none">
            {prompt.defenders.length > 1 && <span className="text-[13px] text-muted">Attack</span>}
            {prompt.defenders.length > 1 &&
              prompt.defenders.map((id) => (
                <button key={id} type="button" aria-pressed={selection.defender === id} className={chip(selection.defender === id)} onClick={() => change({ defender: id })}>
                  {label(id)}
                </button>
              ))}
            <button
              type="button"
              className={btn.quiet}
              onClick={() => change({ attacks: count === prompt.canAttack.length ? {} : Object.fromEntries(prompt.canAttack.map((id) => [id, selection.attacks[id] ?? selection.defender ?? prompt.defenders[0]])) })}
            >
              {count === prompt.canAttack.length ? t("prompt.attackers.clear") : t("prompt.attackers.attackAll")}
            </button>
          </div>
        );
        hint = "Tap your creatures.";
        actions = confirm(count === 0 ? t("prompt.attackers.noAttack") : `Attack with ${count}`);
        break;
      }
      case "blockers": {
        const count = Object.keys(selection.blocks).length;
        hint = selection.armed ? `Now tap the attacker ${label(selection.armed)} blocks.` : prompt.attackers.length > 1 ? "Tap a blocker, then the attacker it blocks." : "Tap a creature to block with it.";
        actions = confirm(count === 0 ? t("prompt.blockers.noBlock") : `Block with ${count}`);
        break;
      }
      case "order":
        body = (
          <ol className="flex flex-col gap-1.5">
            {selection.order.map((id, index) => (
              <li key={id} className="flex items-center gap-2 rounded-2xl border border-line bg-[color-mix(in_srgb,var(--text)_6%,var(--bg))] py-1 pr-1 pl-3.5">
                <span className="font-mono text-[13px] text-muted">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate text-[14px]">{label(id)}</span>
                <button type="button" className={stdIcon()} disabled={index === 0} onClick={() => change({ order: moveInOrder(selection.order, id, -1) })} aria-label={`Move ${label(id)} earlier`}>
                  <CaretUpIcon size={16} />
                </button>
                <button type="button" className={stdIcon()} disabled={index === selection.order.length - 1} onClick={() => change({ order: moveInOrder(selection.order, id, 1) })} aria-label={`Move ${label(id)} later`}>
                  <CaretDownIcon size={16} />
                </button>
              </li>
            ))}
          </ol>
        );
        hint = t("prompt.order.hint");
        actions = confirm("Confirm order");
        break;
      case "piles":
        body = (
          <div className="-mx-1 flex flex-nowrap gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [&>*]:flex-none">
            {prompt.piles.map((pile, index) => (
              <button key={index} type="button" className={btn.secondary} onClick={() => answer({ kind: "piles", pile: index })}>
                Pile {index + 1} <span className="font-mono text-muted">{pile.length}</span>
              </button>
            ))}
          </div>
        );
        hint = "The piles are shown above.";
        break;
      case "distribute": {
        const given = prompt.among.reduce((sum, id) => sum + (selection.amounts[id] ?? 0), 0);
        const left = prompt.total - given;
        body = (
          <ul className="flex flex-col gap-1.5">
            {prompt.among.map((id) => {
              const amount = selection.amounts[id] ?? 0;
              return (
                <li key={id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-[color-mix(in_srgb,var(--text)_6%,var(--bg))] py-1 pr-1 pl-3.5">
                  <span className="min-w-0 truncate text-[14px]">{label(id)}</span>
                  <Stepper value={amount} min={prompt.min} max={amount + left} onChange={(value) => change({ amounts: { ...selection.amounts, [id]: value } })} label={`for ${label(id)}`} />
                </li>
              );
            })}
          </ul>
        );
        hint = left === 0 ? `All ${prompt.total} given out.` : t("prompt.distribute.remaining", { left });
        actions = (
          <>
            {back}
            {confirm(t("prompt.pick.confirm"))}
          </>
        );
        break;
      }
    }
  }

  return (
    <section className={`play-panel flex min-h-[84px] max-h-full flex-col gap-2.5 px-4 py-3 ${busy ? "pointer-events-none opacity-55" : ""}`} aria-label="Your move" aria-live="polite" aria-busy={busy || undefined}>
      {source && (
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="w-11 flex-none overflow-hidden rounded-md border border-line bg-surface-2">
            {source.image ? <CardPicture url={source.image.normal} alt="" /> : <span className="block aspect-[5/7] w-full" />}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[14px] leading-tight font-semibold">{source.name || t("badge.faceDown")}</p>
            <p className="truncate font-mono text-[10px] tracking-[0.12em] text-muted uppercase">{sourceTag || source.typeLine}</p>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
        <div className="min-w-[7.5rem] flex-1">
          <p className={`text-[14px] leading-snug ${prompt ? "font-semibold" : "text-muted"}`}>{prompt ? prompt.text : waiting}</p>
          {hint && <p className={`pt-0.5 text-[12px] text-muted ${body ? "max-sm:hidden" : ""}`}>{hint}</p>}
          {error && (
            <p role="alert" className="pt-1 text-[13px] text-danger">
              {error}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-none items-center gap-2">{actions}</div>}
      </div>
      {body && <div className="play-scroll min-h-0">{body}</div>}
    </section>
  );
}
