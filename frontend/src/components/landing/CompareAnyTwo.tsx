"use client";

import { useState } from "react";
import { SAMPLE_CARDS as C, SAMPLE_VERSIONS as V } from "./sample";

const isLand = (name: string) => /Land/.test(C[name].type);
const spellsFirst = (a: string, b: string) => Number(isLand(a)) - Number(isLand(b)) || a.localeCompare(b);
const column = (name: string) => Math.min(Math.max(Math.round(C[name].mv), 1), 7) - 1;
const counts = (i: number) => {
  const per = [0, 0, 0, 0, 0, 0, 0];
  V[i].cards.forEach((name) => !isLand(name) && per[column(name)]++);
  return per;
};
const average = (i: number) => {
  const spells = V[i].cards.filter((name) => !isLand(name));
  return spells.reduce((sum, name) => sum + C[name].mv, 0) / spells.length;
};

function Arts({ names, kind }: { names: string[]; kind: "in" | "out" }) {
  if (names.length === 0) {
    return (
      <ul className={`arts ${kind}`}>
        <li className="none">Nothing</li>
      </ul>
    );
  }
  const max = names.length > 6 ? 5 : 6;
  return (
    <ul className={`arts ${kind}`}>
      {names.slice(0, max).map((name) => (
        <li key={name}>
          <div className="art" style={{ backgroundImage: `url('${C[name].art}')` }} />
          <div className="nm" title={name}>
            {name}
          </div>
        </li>
      ))}
      {names.length > max && (
        <li>
          <div className="more">+{names.length - max} more</div>
        </li>
      )}
    </ul>
  );
}

/** Two versions of the sample deck side by side: the cards that came in and went out, and how the curve moved. */
export function CompareAnyTwo() {
  const [from, setFrom] = useState(0);
  const [to, setTo] = useState(V.length - 1);
  const a = new Set(V[from].cards), b = new Set(V[to].cards);
  const cameIn = V[to].cards.filter((name) => !a.has(name)).sort(spellsFirst);
  const wentOut = V[from].cards.filter((name) => !b.has(name)).sort(spellsFirst);
  const before = counts(from), after = counts(to), top = Math.max(...before, ...after, 1);
  const lands = (i: number) => V[i].cards.filter(isLand).length;

  const picker = (label: string, value: number, set: (n: number) => void) => (
    <div className="seg" role="group" aria-label={`${label} version`}>
      <span className="lbl font-mono">{label}</span>
      {V.map((v, i) => (
        <button key={v.n} type="button" aria-pressed={value === i} onClick={() => set(i)}>
          v{v.n}
        </button>
      ))}
    </div>
  );

  return (
    <section className="sec cmp" aria-labelledby="compare-title">
      <h2 id="compare-title" className="title">
        Compare any two
      </h2>
      <p className="lede">Pick any two saves. See every card that came in or went out, and how the curve moved.</p>
      <div className="picker">
        {picker("From", from, setFrom)}
        {picker("To", to, setTo)}
      </div>
      <div className="cmp-body">
        <div className="cmp-cards">
          <h3>
            <span>In</span>
            <b className="add">+{cameIn.length}</b>
          </h3>
          <Arts names={cameIn} kind="in" />
          <h3>
            <span>Out</span>
            <b className="cut">&minus;{wentOut.length}</b>
          </h3>
          <Arts names={wentOut} kind="out" />
        </div>
        <div className="cmp-curve">
          <div className="dcurve" aria-hidden="true">
            {before.map((x, k) => {
              const d = after[k] - x;
              return (
                <div key={k} className="dcol">
                  <i className="from" style={{ height: `${(x / top) * 100}%` }} />
                  <i className="to" style={{ height: `${(after[k] / top) * 100}%` }} />
                  {d !== 0 && (
                    <span className={`dl ${d > 0 ? "up" : "down"}`} style={{ bottom: `calc(${(Math.max(x, after[k]) / top) * 100}% + 6px)` }}>
                      {d > 0 ? `+${d}` : `−${-d}`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="daxis" aria-hidden="true">
            {["1", "2", "3", "4", "5", "6", "7+"].map((l) => (
              <span key={l}>{l}</span>
            ))}
          </div>
          <div className="dkey">
            <span>v{V[from].n}</span>
            <span className="to">v{V[to].n}</span>
          </div>
          <dl className="dstats">
            <dt>Cards</dt>
            <dd>
              {V[from].total} to {V[to].total}
            </dd>
            <dt>Avg MV</dt>
            <dd>
              {average(from).toFixed(2)} to {average(to).toFixed(2)}
            </dd>
            <dt>Lands</dt>
            <dd>
              {lands(from)} to {lands(to)} different
            </dd>
          </dl>
        </div>
      </div>
    </section>
  );
}
