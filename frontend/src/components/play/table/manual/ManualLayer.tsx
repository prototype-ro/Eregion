"use client";

/*
 * What manual mode writes on the table: the status of each action at its card (a K1 tab hanging under it) or, when it
 * is about a player or its card is out of view, as a line in the band; and the approval another player asks of this
 * one, at the card it is about, or in the question's place when there is no card to show it at.
 */

import { useEffect, useRef, useState } from "react";
import { besideAnchor } from "@/lib/play/actions";
import { isBadStatus, MANUAL_COPY, statusWords, type Approval, type ManualRecord } from "@/lib/play/manual";
import { useAnchor, type Anchor, type Locator } from "../Actions";
import { Act } from "../PromptBar";
import "../play-actions.css";
import "./manual.css";

/** One action's status, under its card while the card is drawn. */
function NoteAt({ record, locator }: { record: ManualRecord; locator: Locator }) {
  const at = useAnchor(locator, record.object);
  if (!at) return null;
  const bad = isBadStatus(record.status);
  return (
    <p className="mn-tab pa-rise" data-bad={bad || undefined} data-status={record.status} style={{ left: at.x, top: at.y + at.h / 2 + 6 }} role={bad ? "alert" : "status"}>
      <span className="mn-what">{record.label}</span>
      <span className="mn-says">{statusWords(record)}</span>
    </p>
  );
}

export function ManualNotes({ records, locator, narrow, top }: { records: ManualRecord[]; locator: Locator | null; narrow: boolean; top: number }) {
  if (records.length === 0) return null;
  // At the card when it is drawn; otherwise (a player, a card moved out of view) in the band.
  const atCard = locator ? records.filter((record) => record.object && locator.screenOf(record.object)) : [];
  const inBand = records.filter((record) => !atCard.includes(record));
  return (
    <>
      {locator && atCard.map((record) => <NoteAt key={record.id} record={record} locator={locator} />)}
      {inBand.length > 0 && (
        <div className="mn-notes" style={narrow ? { left: 0, right: 0, top: top + 96, alignItems: "center" } : { left: 6, bottom: "calc(12px + var(--life) + 10px + var(--hit) + 4px)" }} aria-live="polite">
          {inBand.slice(-3).map((record) => (
            <p key={record.id} className="mn-note pa-rise" data-bad={isBadStatus(record.status) || undefined} data-status={record.status}>
              <span className="mn-what">{record.label}</span>
              <span className="mn-says">{statusWords(record)}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

const capital = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function ApprovalWords({ approval, answer }: { approval: Approval; answer: (value: boolean) => void }) {
  return (
    <>
      <p className="play-caps pa-tag">
        {approval.actor ? (
          <>
            <span className="mn-approval-who">{approval.actor}</span> {MANUAL_COPY.approvalTag.toLowerCase()}
          </>
        ) : (
          MANUAL_COPY.approvalTag
        )}
      </p>
      <p className="pa-name">{capital(approval.what)}</p>
      <p className="pa-rules">{MANUAL_COPY.approvalNote}</p>
      <div className="pa-answers">
        <Act keys="N" onClick={() => answer(false)}>
          {approval.prompt.no || MANUAL_COPY.refuse}
        </Act>
        <Act main keys="Y" onClick={() => answer(true)}>
          {approval.prompt.yes || MANUAL_COPY.allow}
        </Act>
      </div>
    </>
  );
}

/** The approval beside the card it is about, the card outlined in the world's light. */
export function ApprovalAt({ approval, at, screen, answer, outlineOnly = false }: { approval: Approval; at: Anchor; screen: { width: number; height: number; top: number; bottom: number }; answer: (value: boolean) => void; /** On a phone the words go in the question's place; the card is only outlined. */ outlineOnly?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 330, h: 170 });
  useEffect(() => {
    const element = box.current;
    if (element && (Math.abs(element.offsetWidth - size.w) > 2 || Math.abs(element.offsetHeight - size.h) > 2)) setSize({ w: element.offsetWidth, h: element.offsetHeight });
  });
  const place = besideAnchor(at, size, screen);
  return (
    <>
      <span className="mn-approval-card" style={{ left: at.x - at.w / 2, top: at.y - at.h / 2, width: at.w, height: at.h }} aria-hidden />
      {!outlineOnly && <div ref={box} className="mn-approval pa-rise" style={{ left: place.left, top: place.top }} role="alertdialog" aria-label={approval.prompt.text}>
        <ApprovalWords approval={approval} answer={answer} />
      </div>}
    </>
  );
}

/** The approval in the question's place, for an action on the player or a card that is not in view. */
export function ApprovalDocked({ approval, answer, narrow }: { approval: Approval; answer: (value: boolean) => void; narrow: boolean }) {
  return (
    <div className="play-ask mn-docked pa-rise" data-narrow={narrow || undefined} role="alertdialog" aria-label={approval.prompt.text}>
      <ApprovalWords approval={approval} answer={answer} />
    </div>
  );
}
