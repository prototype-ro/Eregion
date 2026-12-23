"use client";

import { CaretDownIcon, CaretUpIcon, MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { ManaCost, ManaText } from "@/components/Mana";
import { t, type CopyKey } from "@/lib/play/copy";
import { countRender } from "@/lib/play/devCount";
import { cleanLabel, flowButtons, isQuickPick, lineHints, oneLineRules, pickCount, promptLines, typedNumber, type FlowButtonId } from "@/lib/play/flow";
import type { Answer, GameObject, Prompt, Seat } from "@/lib/play/protocol";
import { LONG_CHOICE } from "@/lib/play/longChoice";
import { LongChoice } from "./LongChoice";
import { answerFor, chooseKey, distributeRow, keyCounts, moveInOrder, setKeyCount, type Selection } from "@/lib/play/selection";
import { artStrip } from "./StackColumn";

interface Props {
  prompt: Prompt | null;
  /** The player, whose own types a long choice (a creature type) puts first. */
  seat?: Seat | null;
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
  /** What to say while nothing is asked, and a quieter line under it when there is one. */
  waiting: string;
  waitingNote?: string | null;
  /** How many things can be played right now, for the priority prompt. */
  playable: number;
  /** The card a prompt is about, when there is one, named above its text. */
  source?: GameObject | null;
  /** A short word for what the source is doing, such as Spell or Trigger. */
  sourceTag?: string | null;
  /** An answer was sent and the next prompt has not arrived yet: the question stays in place, inert. */
  busy?: boolean;
  /** Hold: a switch, on while `holding`. With it on the game asks the player at every chance to act. */
  onHold?: (() => void) | null;
  holding?: boolean;
  /** End turn (or OK to all) is under way: it can be stopped from the waiting line. */
  onStopPassing?: (() => void) | null;
  /** The table waits on another player: tells them so. `nudgeResting`: one was just sent, the next is not taken yet. */
  onNudge?: (() => void) | null;
  nudgeName?: string;
  nudgeResting?: boolean;
  /** A cost is about to be paid without asking: a short moment to pay now, by hand, or back out. */
  payBeat?: boolean;
  onByHand?: (() => void) | null;
  narrow?: boolean;
  /** True on the player's own turn: the pass to the next turn is then "End turn". */
  ownTurn?: boolean;
  /** Opens the card the prompt is about, to read it. */
  onSource?: (object: GameObject) => void;
  /** Whether keys are shown: beside each answer, and the rest on one line under the answers (wide screens only). */
  keyLine?: boolean;
  /** Whether costs are paid without asking, so that paying by hand has a key worth naming. */
  autoPay?: boolean;
  /** How many spells and abilities are on the stack: with two or more, a respond moment offers "OK to all". */
  stackSize?: number;
  /** The options of a choice are shown at the card it is about (Actions.tsx): only its words and Cancel stay here. */
  choiceAt?: boolean;
  /** A respond moment (something on the stack): the title already says what can be done. */
  respond?: boolean;
}

/** What each button of a priority prompt is called. On another player's turn "End turn" is "To next turn". */
export const flowLabel = (id: FlowButtonId, ownTurn: boolean): string => {
  switch (id) {
    case "ok":
      return t("flow.ok");
    case "okAll":
      return t("flow.okAll");
    case "attack":
      return t("flow.attack");
    case "endTurn":
      return t(ownTurn ? "prompt.priority.passToEndOfTurn" : "prompt.priority.passToNextTurn");
    default:
      return t("prompt.priority.pass");
  }
};
/** What a button does, in full, for a pointer resting on it and for a screen reader; the plain ones need none. */
const FLOW_HINTS: Partial<Record<FlowButtonId, string>> = {
  okAll: t("flow.okAll.hint"),
  attack: t("flow.attack.hint"),
  endTurn: t("flow.endTurn.hint"),
};

/** Hold, as a switch: the diamond is there while it is on. */
export function HoldSwitch({ on, onToggle, keys = true }: { on: boolean; onToggle: () => void; keys?: boolean }) {
  return (
    <Act pressed={on} keys={keys ? "H" : undefined} hint={t("flow.hold.hint")} label={`${t("flow.hold")}: ${t(on ? "table.on" : "table.off")}. ${t("flow.hold.hint")}`} onClick={onToggle}>
      {t("flow.hold")}
    </Act>
  );
}

/** The key that gives an answer, written small beside it. Not shown where there is no keyboard. */
export function Key({ children }: { children: string }) {
  return (
    <kbd className="play-key" aria-hidden>
      {children}
    </kbd>
  );
}

/** A plain answer: spaced capitals. The main one takes the world's light and a line under it. */
export function Act({ main, pressed, disabled, onClick, label, hint, keys, children }: { main?: boolean; pressed?: boolean; disabled?: boolean; onClick: () => void; label?: string; hint?: string; keys?: string; children: React.ReactNode }) {
  return (
    <button type="button" className="play-act" data-main={main || undefined} aria-pressed={pressed} aria-label={label} aria-keyshortcuts={keys} title={hint} disabled={disabled} onClick={onClick}>
      <span className="play-act-label">{children}</span>
      {keys && <Key>{keys}</Key>}
    </button>
  );
}

/** A count with a minus and a plus. A press on the number itself lets it be typed (X = 40 is not forty presses), kept between `min` and `max`. */
export function Stepper({ value, min, max, onChange, label }: { value: number; min: number; max: number; onChange: (value: number) => void; label: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    const next = typed === null ? null : typedNumber(typed, min, max);
    setTyped(null);
    if (next !== null && next !== value) onChange(next);
  };
  return (
    <span className="inline-flex flex-none items-center">
      <button type="button" className="play-sign" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={t("table.less", { what: label })}>
        <MinusIcon size={14} />
      </button>
      {typed === null ? (
        <button type="button" className="play-num play-count min-w-10 text-center text-[26px]" disabled={max <= min} onClick={() => setTyped(String(value))} aria-label={t("table.typeNumber", { what: label, value })} title={t("table.typeNumber.hint", { min, max })} aria-live="polite">
          {value}
        </button>
      ) : (
        <input
          autoFocus
          className="play-num play-count-input text-center text-[26px]"
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          enterKeyHint="done"
          value={typed}
          aria-label={t("table.typeNumber", { what: label, value })}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setTyped(event.currentTarget.value.replace(/[^0-9-]/g, "").slice(0, 6))}
          onBlur={commit}
          onKeyDown={(event) => {
            // Enter takes the number and Escape gives it up; neither reaches the question's own keys.
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
              commit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setTyped(null);
            }
          }}
        />
      )}
      <button type="button" className="play-sign" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={t("table.more", { what: label })}>
        <PlusIcon size={14} />
      </button>
    </span>
  );
}

/**
 * The one place a prompt is answered from, in the lower band: the question (a title and one line of detail) and its
 * answers as plain spaced capitals, the main answer in the world's light with a line under it. Cards are chosen on
 * the table; what a question needs beyond that (a list of options, an order, amounts) opens upward as a plain list.
 */
export function PromptBar({ prompt, selection, change, answer, cancel, label, offTable, pick, error, waiting, waitingNote, playable, source, sourceTag, busy, onHold, holding = false, onStopPassing, onNudge, nudgeName, nudgeResting = false, payBeat = false, onByHand, narrow, ownTurn = false, onSource, keyLine = true, autoPay = false, stackSize = 0, choiceAt = false, respond = false, seat = null }: Props) {
  countRender("PromptBar");
  const ready = prompt ? answerFor(prompt, selection) : null;
  const confirm = (text: string) => (
    <Act main disabled={!ready} keys="Enter" onClick={() => ready && answer(ready)}>
      {text}
    </Act>
  );
  // Cancel is offered only where the engine says backing out costs nothing.
  const back = prompt?.cancellable ? (
    <Act keys="Esc" onClick={cancel}>
      {t("prompt.cancel")}
    </Act>
  ) : null;

  let body: React.ReactNode = null;
  let actions: React.ReactNode = null;
  let hint: string | null = null;

  if (prompt) {
    switch (prompt.kind) {
      case "priority": {
        // One main button, worded for why the game stopped here (lib/play/flow.ts), and Hold beside it.
        const can = playable > 0 ? (playable === 1 ? t("table.hint.playableOne") : t("table.hint.playable", { count: playable })) : null;
        const flow = prompt.flow as string | undefined;
        hint = flow === "held" ? t("flow.hint.held") : flow === "combat" ? t("flow.hint.combat") : respond ? can : (can ?? t("table.hint.nothing"));
        actions = (
          <>
            {onHold && <HoldSwitch on={holding} onToggle={onHold} keys={!narrow} />}
            {flowButtons(prompt, stackSize).map((button) => (
              <Act key={button.id} main={button.main} keys={button.key ?? undefined} hint={FLOW_HINTS[button.id]} label={FLOW_HINTS[button.id] ? `${flowLabel(button.id, ownTurn)}. ${FLOW_HINTS[button.id]}` : undefined} onClick={() => answer(button.answer)}>
                {flowLabel(button.id, ownTurn)}
              </Act>
            ))}
          </>
        );
        break;
      }
      case "mulligan":
        hint = t("table.hint.handSize", { count: prompt.handSize });
        actions = (
          <>
            <Act keys="M" onClick={() => answer({ kind: "mulligan", keep: false })}>
              {t("prompt.mulligan.mulligan")}
            </Act>
            <Act main keys="K" onClick={() => answer({ kind: "mulligan", keep: true })}>
              {t("prompt.mulligan.keep")}
            </Act>
          </>
        );
        break;
      case "yesNo":
        actions = (
          <>
            <Act keys="N" onClick={() => answer({ kind: "yesNo", value: false })}>
              <ManaText text={cleanLabel(prompt.no)} />
            </Act>
            <Act main keys="Y" onClick={() => answer({ kind: "yesNo", value: true })}>
              <ManaText text={cleanLabel(prompt.yes)} />
            </Act>
          </>
        );
        break;
      case "choice": {
        const single = prompt.min === 1 && prompt.max === 1;
        // Modes that may be taken more than once (Confluences): a count for each, up to `max` in all.
        const counts = keyCounts(selection.keys);
        const full = selection.keys.length >= prompt.max;
        body = prompt.options.length >= LONG_CHOICE && !prompt.repeats ? (
          <LongChoice prompt={prompt} seat={seat} chosen={selection.keys} optionClass="play-opt" listClass="play-list" onOption={(key) => (single ? answer({ kind: "choice", keys: [key] }) : change({ keys: chooseKey(prompt, selection.keys, key) }))} />
        ) : (
          <ul className="play-list">
            {prompt.options.map((option, at) => {
              const on = selection.keys.includes(option.key);
              const words = (
                <span className="min-w-0">
                  <ManaText text={cleanLabel(option.label)} />
                </span>
              );
              if (prompt.repeats && !single) {
                const count = counts[option.key] ?? 0;
                return (
                  <li key={option.key} className="play-line justify-between" data-on={count > 0 || undefined}>
                    <span className="play-opt-key" aria-hidden>
                      {at < 9 ? at + 1 : ""}
                    </span>
                    <span className="min-w-0 flex-1">{words}</span>
                    <Stepper value={count} min={0} max={count + (full ? 0 : 1)} onChange={(value) => change({ keys: setKeyCount(selection.keys, option.key, value, prompt.max) })} label={cleanLabel(option.label)} />
                  </li>
                );
              }
              return (
                <li key={option.key}>
                  <button
                    type="button"
                    aria-pressed={on}
                    className="play-opt"
                    onClick={() => {
                      if (single) answer({ kind: "choice", keys: [option.key] });
                      else change({ keys: chooseKey(prompt, selection.keys, option.key) });
                    }}
                  >
                    {/* The table numbers the options itself: the number is the key that takes it. */}
                    <span className="play-opt-key" aria-hidden>
                      {at < 9 ? at + 1 : ""}
                    </span>
                    {words}
                  </button>
                </li>
              );
            })}
          </ul>
        );
        if (choiceAt) {
          hint = "Choose at the card.";
          actions = back;
          body = null;
          break;
        }
        hint = single ? t("prompt.choice.chooseOne") : prompt.min === prompt.max ? t("table.hint.chooseExact", { count: prompt.min }) : prompt.min <= 0 ? t("prompt.pick.upTo", { max: prompt.max }) : t("table.hint.chooseRange", { min: prompt.min, max: prompt.max });
        if (prompt.repeats && !single) hint = `${hint} ${selection.keys.length} of ${prompt.max} chosen. A mode may be chosen more than once.`;
        actions = (
          <>
            {back}
            {!single && confirm(selection.keys.length === 0 && prompt.min <= 0 ? t("table.chooseNone") : t("prompt.pick.confirm"))}
          </>
        );
        break;
      }
      case "number":
        body = (
          <div className="play-line justify-end">
            <Stepper value={selection.value} min={prompt.min} max={prompt.max} onChange={(value) => change({ value })} label="" />
            <Act onClick={() => change({ value: prompt.max })}>{t("table.most", { max: prompt.max })}</Act>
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
        // One at most wanted: the first tap is the answer, so there is nothing to count and nothing to confirm.
        const quick = isQuickPick(prompt);
        const count = pickCount(selection.picks.length, prompt.min, prompt.max);
        hint = quick
          ? prompt.shown.length > 0
            ? t("table.hint.quickShown")
            : t("table.hint.quickPick")
          : `${t(count.key, count.values)}${prompt.shown.length > 0 ? ` ${t("table.hint.fromShown")}` : prompt.objects.length > offTable.length ? ` ${t("table.hint.tapLit")}` : ""}`;
        const buttons = [...prompt.seats, ...offTable];
        body =
          buttons.length > 0 ? (
            <div className="flex flex-wrap items-center justify-end gap-x-6">
              {buttons.map((id) => (
                <Act key={id} pressed={selection.picks.includes(id)} onClick={() => pick(id)}>
                  {label(id)}
                </Act>
              ))}
            </div>
          ) : null;
        actions = (
          <>
            {back}
            {quick ? (
              prompt.optional && <Act onClick={() => answer({ kind: "pick", ids: [] })}>{t(prompt.shown.length > 0 ? "table.findNothing" : "table.chooseNone")}</Act>
            ) : selection.picks.length === 0 && prompt.optional && prompt.cancellable ? (
              // While the cast can still be backed out of, choosing nothing is never the main answer nor Enter's.
              <>
                <Act onClick={() => answer({ kind: "pick", ids: [] })}>{t("table.chooseNone")}</Act>
                <Act main disabled onClick={() => undefined}>
                  {t("prompt.pick.confirm")}
                </Act>
              </>
            ) : (
              confirm(selection.picks.length === 0 && prompt.optional ? t("table.chooseNone") : t("prompt.pick.confirm"))
            )}
          </>
        );
        break;
      }
      case "mana":
        body = (
          <div className="play-line flex-wrap justify-end gap-x-6">
            <span className="inline-flex items-center gap-2 text-[13px]">
              <span className="opacity-60">{t("table.leftToPay")}</span> <ManaCost cost={prompt.cost} className="text-[18px]" />
            </span>
            {prompt.pool.map((color) => (
              <Act key={color} onClick={() => answer({ kind: "mana", pool: color })} label={t("table.spendPool", { color })}>
                <i className={`ms ms-cost ms-${color.toLowerCase()}`} aria-hidden /> {t("table.fromPool")}
              </Act>
            ))}
          </div>
        );
        hint = payBeat ? t("table.payBeat") : prompt.payable.length > 0 ? t("table.hint.tapSource") : prompt.pool.length > 0 ? t("table.hint.spendPool") : t("table.hint.cannotPay");
        actions = (
          <>
            {back}
            {payBeat && onByHand && <Act onClick={onByHand}>{t("table.payByHand")}</Act>}
            <Act main keys="Enter" onClick={() => answer({ kind: "mana", done: true })}>
              {t("prompt.mana.payAuto")}
            </Act>
          </>
        );
        break;
      case "attackers": {
        const count = Object.keys(selection.attacks).length;
        const all = count === prompt.canAttack.length;
        body =
          prompt.defenders.length > 1 ? (
            <div className="flex flex-wrap items-center justify-end gap-x-6">
              <span className="play-caps opacity-50">{t("table.attack")}</span>
              {prompt.defenders.map((id) => (
                <Act key={id} pressed={selection.defender === id} onClick={() => change({ defender: id })}>
                  {label(id)}
                </Act>
              ))}
            </div>
          ) : null;
        hint = count > 0 ? t("prompt.attackers.count", { count }) : t("table.hint.tapCreatures");
        actions = (
          <>
            {prompt.canAttack.length > 0 && (
              <Act onClick={() => change({ attacks: all ? {} : Object.fromEntries(prompt.canAttack.map((id) => [id, selection.attacks[id] ?? selection.defender ?? prompt.defenders[0]])) })}>{all ? t("prompt.attackers.clear") : t("prompt.attackers.attackAll")}</Act>
            )}
            {confirm(count === 0 ? t("prompt.attackers.noAttack") : t("table.attackWith", { count }))}
          </>
        );
        break;
      }
      case "blockers": {
        const count = Object.keys(selection.blocks).length;
        hint = selection.armed ? t("table.hint.blockArmed", { card: label(selection.armed) }) : prompt.attackers.length > 1 ? t("table.hint.blockTwoStep") : t("table.hint.blockOne");
        actions = confirm(count === 0 ? t("prompt.blockers.noBlock") : t("table.blockWith", { count }));
        break;
      }
      case "order":
        body = (
          <ol className="play-list">
            {selection.order.map((id, index) => (
              <li key={id} className="play-line">
                <span className="play-num w-5 flex-none text-[20px] opacity-60">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate">{label(id)}</span>
                <button type="button" className="play-sign" disabled={index === 0} onClick={() => change({ order: moveInOrder(selection.order, id, -1) })} aria-label={t("table.moveEarlier", { card: label(id) })}>
                  <CaretUpIcon size={16} />
                </button>
                <button type="button" className="play-sign" disabled={index === selection.order.length - 1} onClick={() => change({ order: moveInOrder(selection.order, id, 1) })} aria-label={t("table.moveLater", { card: label(id) })}>
                  <CaretDownIcon size={16} />
                </button>
              </li>
            ))}
          </ol>
        );
        hint = t("prompt.order.hint");
        actions = confirm(t("table.confirmOrder"));
        break;
      case "piles":
        hint = t("table.hint.pilesAbove");
        actions = (
          <>
            {prompt.piles.map((pile, index) => (
              <Act key={index} main={index === 0} keys={index < 9 ? `${index + 1}` : undefined} onClick={() => answer({ kind: "piles", pile: index })}>
                {t("table.pile", { number: index + 1, count: pile.length })}
              </Act>
            ))}
          </>
        );
        break;
      case "distribute": {
        const given = prompt.among.reduce((sum, id) => sum + (selection.amounts[id] ?? 0), 0);
        const left = prompt.total - given;
        body = (
          <ul className="play-list">
            {prompt.among.map((id, index) => {
              const amount = selection.amounts[id] ?? 0;
              const row = distributeRow(prompt, index);
              return (
                <li key={id} className="play-line justify-between">
                  <span className="min-w-0 truncate">{label(id)}</span>
                  <Stepper value={amount} min={row.min} max={Math.min(row.max, amount + left)} onChange={(value) => change({ amounts: { ...selection.amounts, [id]: value } })} label={label(id)} />
                </li>
              );
            })}
          </ul>
        );
        hint = left === 0 ? t("table.hint.allGiven", { total: prompt.total }) : t("prompt.distribute.remaining", { left });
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

  const sourceName = source ? source.name || t("badge.faceDown") : null;
  const words = prompt ? promptLines(prompt.text, source?.name) : null;
  const rules = source ? oneLineRules(source.rulesText) : "";
  const keys = keyLine && !narrow && !busy ? lineHints(prompt, ownTurn, autoPay) : [];

  return (
    <section className="play-ask" data-narrow={narrow || undefined} data-keys={keyLine ? undefined : "off"} data-open={body ? "true" : undefined} aria-label={t("table.yourMove")} aria-live="polite" aria-busy={busy || undefined}>
      {body && <div className="play-ask-body play-scroll">{body}</div>}
      {/* The card the question is about: its picture, its name and one line of its text. A press opens it to read. */}
      {source && sourceName && (
        <button type="button" className="play-ask-source" onClick={() => onSource?.(source)} aria-label={t("table.source.open", { card: sourceName })}>
          <span className="min-w-0">
            <span className="play-caps block truncate">
              <span className="opacity-55">{sourceTag || source.typeLine} · </span>
              {sourceName}
            </span>
            {rules && (
              <span className="play-ask-rules">
                <ManaText text={rules} />
              </span>
            )}
          </span>
          {source.image && <span className="play-ask-thumb" style={artStrip(source, true)} />}
        </button>
      )}
      <div className="play-ask-row">
        <div className="play-ask-text">
          <p className="play-ask-title" style={prompt ? undefined : { opacity: 0.6 }}>
            {words ? <ManaText text={words.title} /> : waiting}
          </p>
          {words?.rest && (
            <p className="play-ask-detail">
              <ManaText text={words.rest} />
            </p>
          )}
          {!prompt && waitingNote && <p className="play-ask-detail">{waitingNote}</p>}
          {hint && <p className="play-ask-detail">{hint}</p>}
          {error && (
            <p role="alert" className="pt-0.5 text-[13px]" style={{ color: "var(--w-hot)" }}>
              {error}
            </p>
          )}
        </div>
        {actions && <div className="play-ask-answers">{actions}</div>}
        {/* With nothing asked: Hold can be turned on for what comes, and a pass that runs on can be stopped. */}
        {!prompt && (onStopPassing || onHold || onNudge) && (
          <div className="play-ask-answers">
            {onNudge && (
              <Act disabled={nudgeResting} hint={t("nudge.action.hint", { player: nudgeName ?? "" })} onClick={onNudge}>
                {t("nudge.action")}
              </Act>
            )}
            {onHold && <HoldSwitch on={holding} onToggle={onHold} keys={!narrow} />}
            {onStopPassing && (
              <Act main keys="Esc" onClick={onStopPassing}>
                {t("table.stopPassing")}
              </Act>
            )}
          </div>
        )}
      </div>
      {keys.length > 0 && (
        <p className="play-keys" aria-label={t("table.keys.label")}>
          {keys.map((one) => (
            <span key={one.hint}>
              <kbd>{one.keys}</kbd> {t(`table.key.${one.hint}` as CopyKey)}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
