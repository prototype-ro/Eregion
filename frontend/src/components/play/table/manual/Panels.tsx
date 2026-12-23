"use client";

/*
 * The panels of a "By hand" menu: what an action needs said before it is sent (how many counters, which player, a
 * token's name). Each lives inside the card's or the player's menu (CardMenu.tsx) in place of its rows. Counts are
 * typed straight into their field; Enter sends the panel's first action. Counters and life stay open for another
 * step; the rest close the menu once sent.
 */

import { MinusIcon, PlusIcon } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import {
  clampCount,
  controlChoices,
  counterChoices,
  counterName,
  EMPTY_TOKEN,
  MANUAL_COPY,
  MAX_COUNT,
  MAX_DELTA,
  MAX_DICE,
  MAX_LIFE_DELTA,
  MAX_SIDES,
  moveEntries,
  OBJECT_COUNTERS,
  SEAT_COUNTERS,
  seatOffer,
  TOKEN_PRESETS,
  tokenAction,
  type ManualPanel,
  type TokenForm,
} from "@/lib/play/manual";
import type { GameObject, ManualAction, Seat, SeatId, TableState } from "@/lib/play/protocol";
import "./manual.css";

interface PanelProps {
  panel: ManualPanel;
  /** The card the menu is about (card panels). */
  object?: GameObject | null;
  /** Its zone, for the words of a move. */
  zone?: string;
  /** The player the menu is about (player panels). */
  seat?: Seat | null;
  state: TableState;
  you: SeatId | null;
  send: (action: ManualAction) => void;
  close: () => void;
}

export function ManualPanelView(props: PanelProps) {
  const { panel, object, seat } = props;
  switch (panel) {
    case "move":
      return object ? <MovePanel {...props} object={object} /> : null;
    case "counters":
      return object ? <CountersPanel {...props} usual={OBJECT_COUNTERS} present={object.counters} target={{ object: object.id }} /> : null;
    case "seatCounters":
      return seat ? <CountersPanel {...props} usual={SEAT_COUNTERS} present={seat.counters} target={{ seat: seat.id }} /> : null;
    case "pt":
      return object ? <PtPanel {...props} object={object} /> : null;
    case "control":
      return object ? <ControlPanel {...props} object={object} /> : null;
    case "life":
      return seat ? <LifePanel {...props} seat={seat} /> : null;
    case "library":
      return seat ? <LibraryPanel {...props} seat={seat} /> : null;
    case "token":
      return <TokenPanel {...props} />;
    case "dice":
      return <DicePanel {...props} />;
  }
}

/** A row that sends: the table menu's row. */
function Row({ children, onClick, hint }: { children: React.ReactNode; onClick: () => void; hint?: string }) {
  return (
    <button type="button" role="menuitem" className="play-menu-row" onClick={onClick} title={hint}>
      <span className="min-w-0">{children}</span>
    </button>
  );
}

/** A whole number typed straight in, held to [min, max] when it is used. */
function CountField({ label, value, onChange, min, max, autoFocus, onEnter, wide }: { label: string; value: string; onChange: (value: string) => void; min: number; max: number; autoFocus?: boolean; onEnter?: () => void; wide?: boolean }) {
  const id = useId();
  return (
    <label className="mn-field" htmlFor={id} data-wide={wide || undefined}>
      <span className="play-caps mn-label">{label}</span>
      <input
        id={id}
        className="mn-input mn-number"
        inputMode="numeric"
        autoComplete="off"
        value={value}
        data-autofocus={autoFocus || undefined}
        onChange={(event) => onChange(event.target.value.replace(/[^\d-]/g, "").slice(0, 4))}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            onChange(String(clampCount(Number(value) + (event.key === "ArrowUp" ? 1 : -1), min, max, min)));
          } else if (event.key === "Enter" && onEnter) {
            event.preventDefault();
            onEnter();
          }
        }}
        aria-describedby={`${id}-range`}
      />
      <span id={`${id}-range`} className="sr-only">{`${min} to ${max}`}</span>
    </label>
  );
}

function TextField({ label, value, onChange, autoFocus, onEnter, placeholder, maxLength, list }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean; onEnter?: () => void; placeholder?: string; maxLength: number; list?: string }) {
  const id = useId();
  return (
    <label className="mn-field" htmlFor={id} data-wide>
      <span className="play-caps mn-label">{label}</span>
      <input
        id={id}
        className="mn-input"
        autoComplete="off"
        spellCheck={false}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        list={list}
        data-autofocus={autoFocus || undefined}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && onEnter) {
            event.preventDefault();
            onEnter();
          }
        }}
      />
    </label>
  );
}

/** An answer at the foot of a panel: the table's spaced capitals. */
function Answer({ children, onClick, main, disabled }: { children: React.ReactNode; onClick: () => void; main?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className="play-act" data-main={main || undefined} disabled={disabled} onClick={onClick}>
      <span className="play-act-label">{children}</span>
    </button>
  );
}

function MovePanel({ object, zone = "", send, close }: PanelProps & { object: GameObject }) {
  return (
    <>
      {moveEntries(object, zone).map((entry) => (
        <Row
          key={entry.key}
          onClick={() => {
            if (entry.run.do !== "manual") return;
            send(entry.run.action);
            close();
          }}
        >
          {entry.label}
        </Row>
      ))}
    </>
  );
}

/** Counters on a card or a player: how many, then a line per kind with remove and add. */
function CountersPanel({ usual, present, target, send }: PanelProps & { usual: readonly string[]; present: Record<string, number>; target: { object?: string; seat?: string } }) {
  const [count, setCount] = useState("1");
  const [custom, setCustom] = useState("");
  const amount = clampCount(count, 1, MAX_DELTA, 1);
  const step = (counter: string, sign: 1 | -1) => send({ kind: "counters", ...target, counter, delta: sign * amount });
  const customName = counterName(custom);
  return (
    <div className="mn-panel">
      <CountField label={MANUAL_COPY.count} value={count} onChange={setCount} min={1} max={MAX_DELTA} autoFocus onEnter={() => step(usual[0], 1)} />
      <ul className="mn-list">
        {counterChoices(usual, present).map((name) => (
          <li key={name} className="mn-line">
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="play-num mn-have" aria-label={`${present[name] ?? 0} now`}>
              {present[name] ?? 0}
            </span>
            <button type="button" className="play-sign" onClick={() => step(name, -1)} aria-label={`${MANUAL_COPY.remove} ${amount} ${name}`} disabled={(present[name] ?? 0) <= 0}>
              <MinusIcon size={14} />
            </button>
            <button type="button" className="play-sign" onClick={() => step(name, 1)} aria-label={`${MANUAL_COPY.add} ${amount} ${name}`}>
              <PlusIcon size={14} />
            </button>
          </li>
        ))}
        <li className="mn-line">
          <input className="mn-input mn-inline" value={custom} maxLength={24} placeholder={MANUAL_COPY.customCounter} aria-label={MANUAL_COPY.counterName} onChange={(event) => setCustom(event.target.value)} onKeyDown={(event) => event.key === "Enter" && customName && (event.preventDefault(), step(customName, 1))} />
          <button type="button" className="play-sign" disabled={!customName} onClick={() => customName && step(customName, -1)} aria-label={`${MANUAL_COPY.remove} ${amount} ${custom.trim() || MANUAL_COPY.customCounter}`}>
            <MinusIcon size={14} />
          </button>
          <button type="button" className="play-sign" disabled={!customName} onClick={() => customName && step(customName, 1)} aria-label={`${MANUAL_COPY.add} ${amount} ${custom.trim() || MANUAL_COPY.customCounter}`}>
            <PlusIcon size={14} />
          </button>
        </li>
      </ul>
    </div>
  );
}

function PtPanel({ object, send, close }: PanelProps & { object: GameObject }) {
  const [power, setPower] = useState(object.power && /^\d+$/.test(object.power) ? object.power : "");
  const [toughness, setToughness] = useState(object.toughness && /^\d+$/.test(object.toughness) ? object.toughness : "");
  const ready = /^\d+$/.test(power) && /^\d+$/.test(toughness);
  const set = () => {
    if (!ready) return;
    send({ kind: "pt", object: object.id, mode: "set", power: clampCount(power, 0, MAX_DELTA), toughness: clampCount(toughness, 0, MAX_DELTA) });
    close();
  };
  const add = (p: number, t: number) => {
    send({ kind: "pt", object: object.id, mode: "add", power: p, toughness: t });
    close();
  };
  return (
    <div className="mn-panel">
      <Row onClick={() => add(1, 1)}>+1/+1</Row>
      <Row onClick={() => add(-1, -1)}>-1/-1</Row>
      <Row onClick={() => add(1, 0)}>+1/+0</Row>
      <Row onClick={() => add(0, 1)}>+0/+1</Row>
      <div className="mn-fields">
        <CountField label={MANUAL_COPY.power} value={power} onChange={setPower} min={0} max={MAX_DELTA} onEnter={set} />
        <CountField label={MANUAL_COPY.toughness} value={toughness} onChange={setToughness} min={0} max={MAX_DELTA} onEnter={set} />
        <Answer main disabled={!ready} onClick={set}>
          {MANUAL_COPY.set}
        </Answer>
      </div>
      <Row
        onClick={() => {
          send({ kind: "pt", object: object.id, mode: "reset" });
          close();
        }}
      >
        {MANUAL_COPY.reset}
      </Row>
    </div>
  );
}

function ControlPanel({ object, state, you, send, close }: PanelProps & { object: GameObject }) {
  return (
    <>
      {controlChoices(object, state).map((seat) => (
        <Row
          key={seat.id}
          onClick={() => {
            send({ kind: "control", object: object.id, to: seat.id });
            close();
          }}
        >
          {seat.id === you ? `${seat.name} (you)` : seat.name}
        </Row>
      ))}
    </>
  );
}

/** How long quick presses of the life steps are added up before they go as one change (one approval, one log line). */
const LIFE_GATHER_MS = 900;

function LifePanel({ seat, send }: PanelProps & { seat: Seat }) {
  const [by, setBy] = useState("");
  const change = (delta: number) => delta !== 0 && Math.abs(delta) <= MAX_LIFE_DELTA && send({ kind: "life", seat: seat.id, delta });
  // Steps pressed in a row are one change: at a relaxed table each change asks the other player once.
  const [gathered, setGathered] = useState(0);
  const pending = useRef({ delta: 0, timer: null as ReturnType<typeof setTimeout> | null });
  const flush = useRef(() => {});
  flush.current = () => {
    const { delta, timer } = pending.current;
    if (timer) clearTimeout(timer);
    pending.current = { delta: 0, timer: null };
    setGathered(0);
    change(delta);
  };
  // Closing the panel sends what was gathered at once.
  useEffect(() => () => flush.current(), []);
  const step = (delta: number) => {
    const next = Math.max(-MAX_LIFE_DELTA, Math.min(MAX_LIFE_DELTA, pending.current.delta + delta));
    if (pending.current.timer) clearTimeout(pending.current.timer);
    pending.current = { delta: next, timer: setTimeout(() => flush.current(), LIFE_GATHER_MS) };
    setGathered(next);
  };
  const typed = Number(by);
  const ready = /^-?\d+$/.test(by) && typed !== 0 && Math.abs(typed) <= MAX_LIFE_DELTA;
  return (
    <div className="mn-panel">
      <p className="mn-life">
        <span className="play-caps mn-label">{MANUAL_COPY.life}</span>
        <span className="play-num mn-life-now">
          {seat.life}
          {gathered !== 0 && <span className="mn-life-pending">{gathered > 0 ? ` +${gathered}` : ` ${gathered}`}</span>}
        </span>
      </p>
      <div className="mn-steps" role="group" aria-label={MANUAL_COPY.life}>
        {[-5, -1, 1, 5].map((delta) => (
          <button key={delta} type="button" role="menuitem" className="play-act mn-step" onClick={() => step(delta)}>
            <span className="play-num">{delta > 0 ? `+${delta}` : `${delta}`}</span>
          </button>
        ))}
      </div>
      <div className="mn-fields">
        <CountField label={MANUAL_COPY.changeBy} value={by} onChange={setBy} min={-MAX_LIFE_DELTA} max={MAX_LIFE_DELTA} autoFocus onEnter={() => ready && (change(typed), setBy(""))} wide />
        <Answer
          main
          disabled={!ready}
          onClick={() => {
            change(typed);
            setBy("");
          }}
        >
          {MANUAL_COPY.apply}
        </Answer>
      </div>
    </div>
  );
}

const LIBRARY_VERBS = { draw: "Draw", mill: "Mill", scry: "Scry", surveil: "Surveil" } as const;

function LibraryPanel({ seat, you, send, close }: PanelProps & { seat: Seat }) {
  const [count, setCount] = useState("1");
  const amount = clampCount(count, 1, MAX_COUNT, 1);
  const kinds = seatOffer(seat, you).library;
  const run = (kind: (typeof kinds)[number]) => {
    send({ kind, count: amount });
    close();
  };
  return (
    <div className="mn-panel">
      <CountField label={MANUAL_COPY.count} value={count} onChange={setCount} min={1} max={MAX_COUNT} autoFocus onEnter={() => kinds[0] && run(kinds[0])} />
      {kinds.map((kind) => (
        <Row key={kind} onClick={() => run(kind)}>
          {`${LIBRARY_VERBS[kind]} ${amount}`}
        </Row>
      ))}
    </div>
  );
}

function TokenPanel({ send, close }: PanelProps) {
  const [form, setForm] = useState<TokenForm>(EMPTY_TOKEN);
  const [count, setCount] = useState("1");
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listId = useId();
  const patch = (next: Partial<TokenForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...next }));
  };
  const create = () => {
    const made = tokenAction({ ...form, count: clampCount(count, 1, MAX_COUNT, 1) });
    if ("error" in made) return setError(made.error);
    send(made);
    close();
  };
  return (
    <div className="mn-panel">
      <div className="mn-presets" role="group" aria-label="Common tokens">
        {TOKEN_PRESETS.map((preset) => (
          <button key={preset.name} type="button" className="play-act mn-preset" aria-pressed={form.name.toLowerCase() === preset.name.toLowerCase()} onClick={() => patch({ name: preset.name })}>
            {preset.name}
          </button>
        ))}
      </div>
      <datalist id={listId}>
        {TOKEN_PRESETS.map((preset) => (
          <option key={preset.name} value={preset.name} />
        ))}
      </datalist>
      <TextField label={MANUAL_COPY.tokenName} value={form.name} onChange={(name) => patch({ name })} maxLength={40} list={listId} autoFocus onEnter={create} />
      <div className="mn-fields">
        <CountField label={MANUAL_COPY.count} value={count} onChange={setCount} min={1} max={MAX_COUNT} onEnter={create} />
        <button type="button" className="play-act" aria-checked={form.tapped} role="menuitemcheckbox" onClick={() => patch({ tapped: !form.tapped })}>
          {MANUAL_COPY.tapped}
        </button>
        <button type="button" className="play-act" aria-expanded={more} onClick={() => setMore((open) => !open)}>
          {more ? "Fewer" : "More"}
        </button>
      </div>
      {more && (
        <>
          <div className="mn-fields">
            <CountField label={MANUAL_COPY.power} value={form.power} onChange={(power) => patch({ power })} min={0} max={MAX_DELTA} onEnter={create} />
            <CountField label={MANUAL_COPY.toughness} value={form.toughness} onChange={(toughness) => patch({ toughness })} min={0} max={MAX_DELTA} onEnter={create} />
          </div>
          <TextField label={MANUAL_COPY.tokenColors} value={form.colors} onChange={(colors) => patch({ colors: colors.toUpperCase().replace(/[^WUBRGC ]/g, "") })} maxLength={11} placeholder="G" onEnter={create} />
          <TextField label={MANUAL_COPY.tokenTypes} value={form.types} onChange={(types) => patch({ types })} maxLength={60} placeholder="Creature - Elf Warrior" onEnter={create} />
        </>
      )}
      {error && (
        <p className="mn-error" role="alert">
          {error}
        </p>
      )}
      <div className="mn-foot">
        <Answer main onClick={create} disabled={!form.name.trim()}>
          {MANUAL_COPY.create}
        </Answer>
      </div>
    </div>
  );
}

function DicePanel({ send, close }: PanelProps) {
  const [sides, setSides] = useState("6");
  const [count, setCount] = useState("1");
  const amount = clampCount(count, 1, MAX_DICE, 1);
  const roll = (faces: number) => {
    send(amount === 1 ? { kind: "roll", sides: faces, count: 1 } : { kind: "roll", sides: faces, count: amount });
    close();
  };
  const custom = clampCount(sides, 2, MAX_SIDES, 6);
  return (
    <div className="mn-panel">
      <Row onClick={() => roll(6)}>{amount === 1 ? "Roll a d6" : `Roll ${amount}d6`}</Row>
      <Row onClick={() => roll(20)}>{amount === 1 ? "Roll a d20" : `Roll ${amount}d20`}</Row>
      <div className="mn-fields">
        <CountField label={MANUAL_COPY.dice} value={count} onChange={setCount} min={1} max={MAX_DICE} onEnter={() => roll(custom)} />
        <CountField label={MANUAL_COPY.sides} value={sides} onChange={setSides} min={2} max={MAX_SIDES} onEnter={() => roll(custom)} />
        <Answer main onClick={() => roll(custom)}>
          {`${MANUAL_COPY.roll} ${amount === 1 ? "" : amount}d${custom}`}
        </Answer>
      </div>
    </div>
  );
}
