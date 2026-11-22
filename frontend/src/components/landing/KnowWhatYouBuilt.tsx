import { SAMPLE_ANALYSIS as A, SAMPLE_CARDS as C } from "./sample";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const list = (items: readonly string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

function Card({ name }: { name: string }) {
  return (
    <figure>
      <div className="art" style={{ backgroundImage: `url('${C[name]?.art ?? ""}')` }} />
      <figcaption>{name}</figcaption>
    </figure>
  );
}

/** What Eregion works out from the sample deck's list, from the real analysis of its newest version. */
export function KnowWhatYouBuilt() {
  const turns = Object.entries(A.commanderByTurn) as [string, number][];
  const top = Math.max(...turns.map(([, v]) => v));
  const commanderShare = A.commanderByTurn[String(A.commanderTurn) as keyof typeof A.commanderByTurn];
  return (
    <section className="sec ana" aria-labelledby="analysis-title">
      <h2 id="analysis-title" className="title">
        Know what you built
      </h2>
      <p className="lede">Eregion reads the list and works out the bracket, the speed, the combos and how the table will feel. This is the deck above.</p>
      <div className="bento">
        <article className="cell c-bracket">
          <span className="k">Bracket</span>
          <p className="big">{A.bracket}</p>
          <p>
            <b>{A.bracketName}.</b> {A.bracketReason.replace("Game Changers.", `Game Changers, ${list(A.gameChangers)}.`)}
          </p>
          <p>{A.bracketChange}</p>
          <div className="duo">
            {A.gameChangers.map((name) => (
              <Card key={name} name={name} />
            ))}
          </div>
        </article>
        <article className="cell c-feel">
          <span className="k">How the table will feel</span>
          <p className="mid">{A.feel}</p>
          <div className="ticks" role="img" aria-label={`Level ${A.feelLevel + 1} of ${A.feelLevels.length}`}>
            {A.feelLevels.map((level, k) => (
              <i key={level} className={k <= A.feelLevel ? "on" : ""} />
            ))}
          </div>
          <div className="scale">
            <span>{A.feelLevels[0]}</span>
            <span>{A.feelLevels[A.feelLevels.length - 1]}</span>
          </div>
          <p>
            {A.feelText} {list(A.feelCards)} all clear the board.
          </p>
        </article>
        <article className="cell c-speed">
          <span className="k">Speed, from {A.games} solo games</span>
          <p>
            <b>
              Miirym hits the table by turn {A.commanderTurn} in {pct(commanderShare)} of games.
            </b>
          </p>
          <div className="bars">
            {turns.map(([turn, share]) => (
              <div key={turn}>
                <i style={{ height: `${(share / top) * 100}%` }} />
                <span>
                  <span>T{turn}</span>
                  <b>{pct(share)}</b>
                </span>
              </div>
            ))}
          </div>
        </article>
        <article className="cell c-keep">
          <span className="k">Opening hands</span>
          <p className="big">{pct(A.keepable)}</p>
          <p>are keepable, with 2 to 5 lands. A land drop on turn 3 comes {pct(A.landDropTurn3)} of the time.</p>
        </article>
        <article className="cell c-combo">
          <span className="k">Combos</span>
          <p>
            <b>1 in the deck:</b> {list(A.combo)} give {A.comboMakes.toLowerCase()}. {A.combosOneAway} more are one card away.
          </p>
          <div className="duo">
            <Card name={A.combo[0]} />
            <span className="plus">+</span>
            <Card name={A.combo[1]} />
          </div>
        </article>
      </div>
    </section>
  );
}
