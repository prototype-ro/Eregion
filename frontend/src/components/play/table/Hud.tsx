"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t, type CopyKey } from "@/lib/play/copy";
import { countRender } from "@/lib/play/devCount";
import { DARK_COLOUR_KEYS } from "@/lib/play/fx";
import type { Speed } from "@/lib/play/pace";
import { inCombat } from "@/lib/play/priority";
import { MANA_COLORS, type Seat, type SeatId, type TableState } from "@/lib/play/protocol";
import type { LogLine } from "@/lib/play/session";
import type { TableView } from "@/lib/play/views";
import { CARD_LOOK, CARD_LOOK_KEYS, CARD_SIZE_MAX, CARD_SIZE_MIN, LAYOUTS, nextKey, stepCardSize, worldOf, WORLDS, type TableSettings } from "@/lib/play/worlds";
import { MANUAL_COPY, manualLine } from "@/lib/play/manual";
import { HandStat, LIFE_HAND, LifeStat, type LifeHandVariant } from "./LifeHand";
import "./manual/manual.css";

export interface LifeFlash {
  delta: number;
  key: number;
}

interface TopBandProps {
  /** social: the Talk button (components/play/table/social), set before the log. */
  talk?: React.ReactNode;
  state: TableState | null;
  you: SeatId | null;
  narrow: boolean;
  /** The table's width, so the band can be fitted again when it changes. */
  width: number;
  view: TableView;
  /** Index of the seat whose table is home to this player. */
  home: number;
  exitHref: string;
  linkNote: string | null;
  /** Something the player can do about the link: take the seat back from another tab. */
  linkAction?: { label: string; run: () => void } | null;
  canConcede: boolean;
  logOpen: boolean;
  onLog: () => void;
  onConcede: () => void;
  onResync: () => void;
  onUndo: () => void;
  /** Absent when this table has no look panel to open. */
  onLook?: () => void;
  onView: (view: TableView | null) => void;
  /** Seats that can be chosen for the open prompt, those already chosen, and what choosing one is called. */
  pickable: ReadonlySet<string>;
  picked: ReadonlySet<string>;
  pickLabel: string;
  onPick: (seat: SeatId) => void;
  flashes: Record<string, LifeFlash>;
  /** Seats where something happened that the player has not looked at yet. */
  news: ReadonlySet<string>;
  /** Seats being attacked or targeted: their life is shown in the world's heat. */
  struck: ReadonlySet<string>;
  /** Whether the other players' playmats are drawn, on the overview. */
  mats: boolean;
  onMats: () => void;
  /** Whether the view goes by itself to where the game asks for something. */
  follow: boolean;
  onFollow: () => void;
  /** Whether a cost with nothing to choose in it is paid without asking. */
  autoPay: boolean;
  onAutoPay: () => void;
  /** How fast the table plays (lib/play/pace.ts); each press of its row takes the next. */
  speed: Speed;
  onSpeed: () => void;
  /** Whether the one-line reminder of keys is shown under the answers. */
  keyHints: boolean;
  onKeyHints: () => void;
  /** Whether the effects make their stand-in sounds. */
  sound: boolean;
  onSound: () => void;
  /** The painted battlefield as the player set it: world, view, where the zones lie, card size. */
  settings: TableSettings;
  onSettings: (patch: Partial<TableSettings>) => void;
  /** How life and the hand are labelled; the table's own choice (LifeHand.tsx) unless a lab says otherwise. */
  lifeHand?: LifeHandVariant;
  /** Rolling back needs priority; the others vote. */
  canRollback?: boolean;
  onRollback?: (turns: 0 | 1) => void;
}

const onOff = (on: boolean) => t(on ? "table.on" : "table.off");

/** What a seat carries besides life and cards: counters on the player, the worst commander damage, floating mana. */
function SeatExtras({ seat }: { seat: Seat }) {
  const counters = Object.entries(seat.counters).filter(([, count]) => count > 0);
  const commander = Object.entries(seat.commanderDamage).filter(([, amount]) => amount > 0);
  const worst = commander.reduce((most, [, amount]) => Math.max(most, amount), 0);
  const mana = MANA_COLORS.filter((color) => seat.manaPool[color] > 0);
  // Monarch, the initiative and any other designation, as plain words in the line.
  const marks = [seat.monarch ? t("badge.monarch") : null, seat.initiative ? t("badge.initiative") : null, ...(seat.designations ?? [])].filter((mark): mark is string => !!mark);
  if (counters.length === 0 && worst === 0 && mana.length === 0 && marks.length === 0) return null;
  return (
    <>
      {marks.map((mark) => (
        <span key={`mark:${mark}`} className="play-seat-designation" style={{ color: "var(--w-accent)", opacity: 1 }}>
          · {mark}
        </span>
      ))}
      {counters.map(([name, count]) => (
        <span key={name}>
          · {name} {count}
        </span>
      ))}
      {worst > 0 && <span title={commander.map(([key, amount]) => `${amount} ${t("control.commanderDamage.from", { commander: key.slice(key.indexOf(":") + 1) || t("badge.commander") }).toLowerCase()}`).join(", ")}>· {t("table.commanderDamage", { amount: worst })}</span>}
      {mana.length > 0 && (
        <span className="play-own-pool inline-flex items-center gap-1.5" aria-label={t("control.manaPool.label")}>
          {mana.map((color) => (
            <span key={color} className="inline-flex items-center gap-0.5">
              <i className={`ms ms-cost ms-${color.toLowerCase()} text-[0.95em]`} aria-label={color} role="img" />
              {seat.manaPool[color]}
            </span>
          ))}
        </span>
      )}
    </>
  );
}

/** A life change, written as a gain or a loss: "+3" in the world's light, "−3" in its heat. */
function Delta({ flash }: { flash: LifeFlash | undefined }) {
  if (!flash || flash.delta === 0) return null;
  return (
    <span key={flash.key} className="play-delta" data-change={flash.delta < 0 ? "down" : "up"} aria-hidden>
      {flash.delta > 0 ? `+${flash.delta}` : `\u2212${-flash.delta}`}
    </span>
  );
}

/** Whether a life total just went down or up, for the number itself to show it for a moment. */
const changeOf = (flash: LifeFlash | undefined): "down" | "up" | undefined => (!flash || flash.delta === 0 ? undefined : flash.delta < 0 ? "down" : "up");

/**
 * The top band, one line: the turn and whose it is ("Combat" while there is one), and at the right the other players
 * (name, life, cards in hand), then the log and the menu. A player's name opens that player's table. There is no box anywhere: the
 * painting darkens into the band.
 */
export function TopBand(props: TopBandProps) {
  countRender("TopBand");
  const variant: LifeHandVariant = props.lifeHand ?? LIFE_HAND;
  const { state, you, narrow, width, view, home, exitHref, linkNote, linkAction, canConcede, logOpen, onLog, onConcede, onResync, onUndo, onLook, onView, pickable, picked, pickLabel, onPick, flashes, news, struck, mats, onMats, follow, onFollow, autoPay, onAutoPay, speed, onSpeed, keyHints, onKeyHints, sound, onSound, settings, onSettings, canRollback = false, onRollback } = props;
  const [menu, setMenu] = useState(false);
  const [sure, setSure] = useState(false);
  /** The roll back asked for, waiting for a second press to be sure. */
  const [rollSure, setRollSure] = useState<0 | 1 | null>(null);
  useEffect(() => {
    if (!menu) {
      setSure(false);
      setRollSure(null);
    }
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const active = state?.seats.find((seat) => seat.id === state.activeSeat);
  // The steps are not shown: whose turn it is, and "Combat" while there is one.
  const combat = !!state && (inCombat(state) || state.combat.length > 0);
  const pregame = !!state && (state.stage === "pregame" || !state.phase);
  const others = state ? state.seats.map((seat, index) => ({ seat, index })).filter(({ seat }) => seat.id !== you) : [];
  const overview = view.kind === "overview";
  const atHome = view.kind === "seat" && view.index === home;
  const viewedSeat = state && view.kind === "seat" ? state.seats[view.index] : null;

  // The line is fitted to its room: everything in full, or the players sliding sideways when there are too many.
  const line = useRef<HTMLDivElement>(null);
  const fitKey = `${width}|${narrow}|${pregame}|${atHome}|${active?.name ?? ""}|${others.map(({ seat }) => `${seat.name}${pickable.has(seat.id) ? "+" : ""}`).join(",")}`;
  const [fit, setFit] = useState({ key: "", level: 0 });
  const level = narrow ? 1 : fit.key === fitKey ? fit.level : 0;
  useLayoutEffect(() => {
    const element = line.current;
    if (!element || narrow) return;
    // What the line would take with nothing squeezed: each part at its own full width, and the gaps between.
    const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
    let need = gap * Math.max(0, element.children.length - 1);
    for (const child of element.children) need += child.scrollWidth;
    if (need > element.clientWidth + 1 && level < 1) setFit({ key: fitKey, level: level + 1 });
    else if (fit.key !== fitKey) setFit({ key: fitKey, level });
  });

  const world = worldOf(settings.world);
  const plate = world.plates.find((one) => one.key === settings.view) ?? world.plates[0];
  const zones = LAYOUTS.find((one) => one.key === settings.layout) ?? LAYOUTS[0];

  const players = (
    <div className="play-others" data-scroll={level >= 1} role="group" aria-label={t("table.players")}>
      {narrow && !atHome && (
        <button type="button" className="play-act" data-main="true" onClick={() => onView(null)}>
          {t("table.myTable")}
        </button>
      )}
      {others.map(({ seat, index }) => {
        const isActive = state?.activeSeat === seat.id && !seat.lost;
        const priority = state?.prioritySeat === seat.id && !seat.lost;
        const viewed = view.kind === "seat" && view.index === index;
        const alert = news.has(seat.id) && !viewed && !overview;
        const pick = pickable.has(seat.id);
        const chosen = picked.has(seat.id);
        const words = `${seat.name}, ${t("table.lifeOf", { life: seat.life })}, ${t("table.inHand", { count: seat.handCount })}${isActive ? `, ${t("table.theirTurn")}` : ""}${priority ? `, ${t("table.hasPriority")}` : ""}${seat.connected ? "" : `, ${t("table.away")}`}${alert ? `, ${t("table.news")}` : ""}`;
        return (
          <span key={seat.id} className="play-seat" data-seat={seat.id} data-active={isActive} data-viewed={viewed && !atHome} data-lost={seat.lost} data-struck={struck.has(seat.id)}>
            <button type="button" className="play-seat-view" aria-pressed={viewed} aria-label={words} title={t("table.openTable", { player: seat.name })} onClick={() => onView({ kind: "seat", index })}>
              <span className="inline-flex items-baseline gap-[9px]">
                {priority && <span className="play-seat-mark" />}
                <span className="play-caps play-seat-name">{seat.name}</span>
                {/* Life and the hand each say what they are, at every width (LifeHand.tsx). */}
                <LifeStat variant={variant} life={seat.life} change={changeOf(flashes[seat.id])}>
                  <Delta flash={flashes[seat.id]} />
                </LifeStat>
                <HandStat variant={variant} count={seat.handCount} />
                <span className="play-caps inline-flex items-baseline gap-[0.7em] opacity-50" style={{ fontSize: "calc(var(--caps) * 0.86)" }}>
                  {seat.lost && <span style={{ color: "var(--w-hot)" }}>{t("table.out")}</span>}
                  {!seat.connected && !seat.lost && <span style={{ color: "var(--w-hot)" }}>{t("table.away")}</span>}
                  <SeatExtras seat={seat} />
                </span>
                {alert && <span className="play-news" />}
              </span>
            </button>
            {pick && (
              <button type="button" className="play-act" data-main="true" aria-pressed={chosen} onClick={() => onPick(seat.id)}>
                {chosen ? t("table.chosen") : pickLabel}
              </button>
            )}
          </span>
        );
      })}
    </div>
  );

  return (
    <header className="play-band-top" data-narrow={narrow}>
      <div ref={line} className="play-band-line">
        {pregame && (
          <span className="play-caps flex-none">
            <span style={{ color: "var(--w-accent)" }}>{t("step.pregame.name")}</span>
            {!narrow && level === 0 && <span className="play-dim"> · {t("step.pregame.hint")}</span>}
          </span>
        )}
        {state && !pregame && (
          <>
            <span className="play-caps flex-none" role="status">
              <span className="play-dim">{t("table.turn", { turn: state.turn })} · </span>
              {active ? (active.id === you ? t("status.yourTurn") : t("table.turnOf", { player: active.name })) : null}
              {combat && <span style={{ color: "var(--w-accent)" }}> · {t("table.combat")}</span>}
              {state.dayNight && (
                <span className="play-dim" data-daynight={state.dayNight}>
                  {" "}
                  · {t(state.dayNight === "night" ? "table.night" : "table.day")}
                </span>
              )}
            </span>
          </>
        )}
        {!narrow && players}
        <span className="flex flex-none items-center" style={{ gap: "inherit", marginLeft: narrow ? "auto" : undefined }}>
          {linkNote && (
            <span className="play-caps" style={{ color: "var(--w-hot)" }} role="status">
              {linkNote}
            </span>
          )}
          {linkAction && (
            <button type="button" className="play-act" data-main="true" onClick={linkAction.run}>
              {linkAction.label}
            </button>
          )}
          {props.talk /* social: Talk */}
          <button type="button" className="play-act" onClick={onLog} aria-expanded={logOpen} aria-label={t("control.gameLog.label")}>
            {t("table.log")}
          </button>
          <button type="button" className="play-act" onClick={() => setMenu((open) => !open)} aria-expanded={menu} aria-haspopup="menu" aria-label={t("control.tableMenu.label")}>
            {t("table.menu")}
          </button>
        </span>
      </div>
      {narrow && others.length > 0 && <div className="play-band-line">{players}</div>}
      {!narrow && state && !atHome && (
        <div className="play-band-line" role="status">
          <span className="play-caps flex-none">{overview ? t("table.overview") : t("table.tableOf", { player: viewedSeat?.name ?? "" })}</span>
          <button type="button" className="play-act" data-main="true" onClick={() => onView(null)}>
            {t("table.backToMine")}
          </button>
        </div>
      )}

      {menu && (
        <>
          <button type="button" className="fixed inset-0 cursor-default" onClick={() => setMenu(false)} aria-label={t("table.closeMenu")} tabIndex={-1} />
          <div role="menu" className="play-menu play-rise play-scroll" style={{ top: narrow ? 44 : "calc(8px + var(--hit))", right: 0 }}>
            {/* The battlefield: each row steps to the next choice, and says which one is set. */}
            <div className="play-menu-group" role="group" aria-label={t("table.battlefield")}>
              <p className="play-menu-head play-caps">{t("table.battlefield")}</p>
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => onSettings({ world: nextKey(WORLDS, settings.world) })}>
                {t("table.world")} <span className="play-caps">{world.name}</span>
              </button>
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => onSettings({ view: settings.view === "above" ? "across" : "above" })}>
                {t("table.view")} <span className="play-caps">{plate.name}</span>
              </button>
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => onSettings({ layout: nextKey(LAYOUTS, settings.layout) })}>
                {t("table.zones")} <span className="play-caps">{zones.name}</span>
              </button>
              <button type="button" role="menuitemcheckbox" aria-checked={settings.zoneFrames} className="play-menu-row" title={t("table.zoneFrames.hint")} onClick={() => onSettings({ zoneFrames: !settings.zoneFrames })}>
                {t("table.zoneFrames")} <span className="play-caps">{onOff(settings.zoneFrames)}</span>
              </button>
              <button type="button" role="menuitemcheckbox" aria-checked={settings.zoneLabels} className="play-menu-row" title={t("table.zoneLabels.hint")} onClick={() => onSettings({ zoneLabels: !settings.zoneLabels })}>
                {t("table.zoneLabels")} <span className="play-caps">{onOff(settings.zoneLabels)}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="play-menu-row"
                title="Identical tokens lie in one pile with their count on its tab. A card's menu can spread or stack one name."
                onClick={() => onSettings({ tokenStacks: settings.tokenStacks === "noncreature" ? "all" : settings.tokenStacks === "all" ? "spread" : "noncreature" })}
              >
                Token stacks <span className="play-caps">{settings.tokenStacks === "noncreature" ? "Non-creature" : settings.tokenStacks === "all" ? "All" : "Spread"}</span>
              </button>
              <div className="play-menu-row !cursor-default">
                <span className="flex-1">{t("table.cardSize")}</span>
                <button type="button" role="menuitem" className="play-act" disabled={settings.cardSize <= CARD_SIZE_MIN} onClick={() => onSettings({ cardSize: stepCardSize(settings.cardSize, -1) })}>
                  {t("table.smaller")}
                </button>
                <span className="play-num w-11 text-center text-[17px] !font-light" aria-live="polite">
                  {Math.round(settings.cardSize * 100)}%
                </span>
                <button type="button" role="menuitem" className="play-act" disabled={settings.cardSize >= CARD_SIZE_MAX} onClick={() => onSettings({ cardSize: stepCardSize(settings.cardSize, 1) })}>
                  {t("table.larger")}
                </button>
              </div>
            </div>
            <div className="play-menu-group">
              {state && state.seats.length > 2 && (
                <button type="button" role="menuitem" className="play-menu-row" onClick={() => (setMenu(false), onView(overview ? null : { kind: "overview" }))}>
                  {overview ? t("table.backToMine") : t("table.overviewAll")}
                </button>
              )}
              {onLook && (
                <button type="button" role="menuitem" className="play-menu-row" onClick={() => (setMenu(false), onLook())}>
                  {t("table.look")}
                </button>
              )}
              {state && state.seats.length > 2 && (
                <button type="button" role="menuitemcheckbox" aria-checked={mats} className="play-menu-row" onClick={onMats}>
                  {t("table.otherMats")} <span className="play-caps">{onOff(mats)}</span>
                </button>
              )}
              <button type="button" role="menuitemcheckbox" aria-checked={follow} className="play-menu-row" onClick={onFollow}>
                {t("table.follow")} <span className="play-caps">{onOff(follow)}</span>
              </button>
              <button type="button" role="menuitemcheckbox" aria-checked={autoPay} className="play-menu-row" title={t("control.autoPay.hint")} onClick={onAutoPay}>
                {t("control.autoPay.label")} <span className="play-caps">{onOff(autoPay)}</span>
              </button>
              {/* Pacing: how long each thing that happens stays readable. Slow, Normal, Fast; each press the next. */}
              <button type="button" role="menuitem" className="play-menu-row" title={t("control.speed.hint")} onClick={onSpeed}>
                {t("control.speed.label")} <span className="play-caps">{t(`control.speed.${speed}` as CopyKey)}</span>
              </button>
              <button type="button" role="menuitemcheckbox" aria-checked={sound} className="play-menu-row" onClick={onSound}>
                {t("table.sound")} <span className="play-caps">{onOff(sound)}</span>
              </button>
              {/* Effects: dark magic's colour (fx/rework.ts), green, violet, or green to violet; each press the next. */}
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => onSettings({ darkColour: DARK_COLOUR_KEYS[(DARK_COLOUR_KEYS.indexOf(settings.darkColour) + 1) % DARK_COLOUR_KEYS.length] })}>
                {t("table.darkColour")} <span className="play-caps">{t(`table.darkColour.${settings.darkColour}` as CopyKey)}</span>
              </button>
              {!narrow && (
                <button type="button" role="menuitemcheckbox" aria-checked={keyHints} className="play-menu-row" title={t("control.keyHints.hint")} onClick={onKeyHints}>
                  {t("control.keyHints.label")} <span className="play-caps">{onOff(keyHints)}</span>
                </button>
              )}
            </div>
            {/* Card readability: how the painting's light, its shadows and its shine sit on the cards. */}
            <div className="play-menu-group" role="group" aria-label={t("table.readability")}>
              <p className="play-menu-head play-caps">
                <span>{t("table.readability")}</span>
                <button
                  type="button"
                  className="play-menu-reset"
                  disabled={CARD_LOOK_KEYS.every((key) => settings[key] === CARD_LOOK[key].value)}
                  onClick={() => onSettings(Object.fromEntries(CARD_LOOK_KEYS.map((key) => [key, CARD_LOOK[key].value])))}
                >
                  {t("table.readability.reset")}
                </button>
              </p>
              {CARD_LOOK_KEYS.map((key) => {
                const range = CARD_LOOK[key];
                const label = t(`table.${key}`);
                // Each as a share of the designed look, which is 100%.
                // A setting whose designed value is zero (ambient) has no "100%" of its own: show it against its top.
                const shown = `${Math.round((settings[key] / (range.value || range.max)) * 100)}%`;
                return (
                  <label key={key} className="play-menu-row play-range-row">
                    <span className="play-range-name">{label}</span>
                    <input
                      type="range"
                      className="play-range"
                      min={range.min}
                      max={range.max}
                      step={range.step}
                      value={settings[key]}
                      aria-valuetext={shown}
                      onChange={(event) => onSettings({ [key]: Number(event.currentTarget.value) })}
                    />
                    <span className="play-num play-range-value">{shown}</span>
                  </label>
                );
              })}
            </div>
            <div className="play-menu-group">
              <Link href="/play/help" target="_blank" role="menuitem" className="play-menu-row" onClick={() => setMenu(false)}>
                {t("help.title")}
              </Link>
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => (setMenu(false), onUndo())}>
                {t("table.askUndo")}
              </button>
              {/* Rolling back asks the other players, so it takes a second press to be sure. */}
              {onRollback &&
                ([0, 1] as const).map((turns) =>
                  rollSure === turns ? (
                    <button key={turns} type="button" role="menuitem" className="play-menu-row" data-tone="hot" onClick={() => (setMenu(false), onRollback(turns))}>
                      {t("table.rollback.sure")}
                    </button>
                  ) : (
                    <button key={turns} type="button" role="menuitem" className="play-menu-row" disabled={!canRollback} title={t("table.rollback.hint")} style={canRollback ? undefined : { opacity: 0.45, cursor: "default" }} onClick={() => setRollSure(turns)}>
                      <span className="whitespace-normal">{t(turns === 0 ? "table.rollback.thisTurn" : "table.rollback.previousTurn")}</span>
                    </button>
                  ),
                )}
              <button type="button" role="menuitem" className="play-menu-row" onClick={() => (setMenu(false), onResync())}>
                {t("table.refresh")}
              </button>
              {canConcede &&
                (sure ? (
                  <button type="button" role="menuitem" className="play-menu-row" data-tone="hot" onClick={() => (setMenu(false), onConcede())}>
                    {t("table.concedeSure")}
                  </button>
                ) : (
                  <button type="button" role="menuitem" className="play-menu-row" onClick={() => setSure(true)}>
                    {t("control.concede.label")}
                  </button>
                ))}
              <Link href={exitHref} role="menuitem" className="play-menu-row">
                {t("control.leaveTable.label")}
              </Link>
            </div>
          </div>
        </>
      )}
    </header>
  );
}

/**
 * The player's own corner of the lower band: life, very large and thin and labelled, then name, hand, library and
 * graveyard, and what else the player carries. When the player can be chosen for a prompt, the word for it follows.
 */
export function OwnCorner({ seat, narrow, flash, struck, pick, chosen, pickLabel, onPick, style, extra, lifeHand = LIFE_HAND }: { seat: Seat; narrow: boolean; flash: LifeFlash | undefined; struck: boolean; pick: boolean; chosen: boolean; pickLabel: string; onPick: () => void; style: React.CSSProperties; /** manual: on a phone, the control for the player's menu by hand. */ extra?: React.ReactNode; /** How life and the hand are labelled (LifeHand.tsx). */ lifeHand?: LifeHandVariant }) {
  countRender("OwnCorner");
  const hand = <HandStat variant={lifeHand} own count={seat.handCount} over={seat.handCount > 7} />;
  return (
    <div className="play-own" data-seat={seat.id} data-narrow={narrow} data-struck={struck} data-variant={lifeHand} style={style}>
      <LifeStat variant={lifeHand} own life={seat.life} change={changeOf(flash)}>
        <Delta flash={flash} />
      </LifeStat>
      {/* Stacked: the hand is a total of its own beside life. Otherwise it leads the line of facts. */}
      {lifeHand === "stacked" && hand}
      <p className="play-caps play-own-facts">
        <span className="play-own-name">{seat.name}</span>
        {lifeHand !== "stacked" && <span className="play-own-hand">· {hand}</span>}
        <span>
          · {t("zone.library.name")} {seat.libraryCount}
        </span>
        <span>
          · {t("zone.graveyard.name")} {seat.graveyard.length}
        </span>
        {seat.exile.length > 0 && (
          <span>
            · {t("zone.exile.name")} {seat.exile.length}
          </span>
        )}
        <SeatExtras seat={seat} />
      </p>
      {extra}
      {pick && (
        <button type="button" className="play-act self-center" data-main="true" aria-pressed={chosen} onClick={onPick}>
          {chosen ? t("table.chosen") : pickLabel}
        </button>
      )}
    </div>
  );
}

/** The game log, newest at the bottom, kept scrolled there unless the reader has scrolled up. */
export function LogList({ log, you }: { log: LogLine[]; you: SeatId | null }) {
  countRender("LogList");
  const box = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const element = box.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [log.length]);
  return (
    <ol
      ref={box}
      className="play-scroll min-h-0 text-[12.5px] leading-[1.7] select-text"
      role="log"
      aria-label={t("control.gameLog.label")}
      onScroll={(event) => {
        const element = event.currentTarget;
        pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24;
      }}
    >
      {log.length === 0 && <li className="opacity-50">{t("table.logEmpty")}</li>}
      {log.map((line) => {
        // manual: a line done by hand is marked so (lib/play/manual.ts, manual/manual.css).
        const hand = manualLine(line.text);
        return (
          <li key={line.seq} className={hand.manual ? "mn-log-line" : undefined} style={{ opacity: line.seat === you ? 1 : 0.6 }}>
            {hand.manual && <span className="mn-log-tag">{MANUAL_COPY.logTag}</span>}
            {hand.text}
          </li>
        );
      })}
    </ol>
  );
}
