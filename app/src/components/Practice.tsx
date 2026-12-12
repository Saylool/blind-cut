// "Try a round vs bot": the same rules, played in plaintext in the browser.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { BoxesView, ChooseBoard, SplitBoard, Stamp, TableSides, type CrateFor } from "./Board";
import { Scoreboard } from "./Play";
import type { View } from "./Screens";
import { ALL, boxMedian, botChoose, botCut, CHOOSER_SIDE, CUTTER_SIDE, deal, judge } from "../practice";
import { maskToIdx } from "../contract/client";
import { lidSound } from "../sfx";

type Phase = "look" | "split" | "bot-choose" | "choose" | "reveal" | "done";
type Played = { round: number; youCut: boolean; outcome: 0 | 1 | 2 };

export function Practice({ go, mainRef }: { go: (v: View) => void; mainRef: RefObject<HTMLElement> }) {
  const [round, setRound] = useState(0);
  const [grades, setGrades] = useState<number[]>(deal);
  const [opened, setOpened] = useState<number[]>([]);
  const [phase, setPhase] = useState<Phase>("look");
  const [mask, setMask] = useState(0);
  const [tookX, setTookX] = useState(false);
  const [score, setScore] = useState({ you: 0, bot: 0 });
  const [played, setPlayed] = useState<Played[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (phase === "reveal") mainRef.current?.scrollTo({ top: 0 });
  }, [phase, mainRef]);

  const youCut = round === 0;
  const mySide = youCut ? CUTTER_SIDE : CHOOSER_SIDE;
  const allOpen = mySide.every((i) => opened.includes(i));
  const showAll = phase === "reveal" || phase === "done";

  // Round 2: the bot cuts while you look in your crates.
  useEffect(() => {
    if (round !== 1 || mask !== 0 || phase !== "look") return;
    timer.current = setTimeout(() => setMask(botCut(grades)), 1600);
    return () => clearTimeout(timer.current);
  }, [round, mask, phase, grades]);
  useEffect(() => {
    if (phase === "look" && allOpen) {
      if (youCut) setPhase("split");
      else if (mask) setPhase("choose");
    }
  }, [phase, allOpen, youCut, mask]);

  const crateFor: CrateFor = (i) => {
    const mine = mySide.includes(i);
    if (mine && opened.includes(i)) return { state: { kind: "open", grade: grades[i] } };
    if (mine) return { state: { kind: "mine-sealed" }, caption: "click to open" };
    if (showAll) return { state: { kind: "shown", grade: grades[i] }, caption: "shown after round" };
    return { state: { kind: "locked" }, caption: "the bot's" };
  };

  const openCrate = (i: number) => {
    if (!mySide.includes(i) || opened.includes(i)) return;
    lidSound();
    setOpened((o) => [...o, i]);
  };
  const openAll = () => {
    lidSound();
    setOpened(mySide);
  };

  const settle = (m: number, x: boolean) => {
    const o = judge(grades, m, x);
    const youWin = (o === 1 && youCut) || (o === 2 && !youCut);
    const botWin = o !== 0 && !youWin;
    setScore((s) => ({ you: s.you + (youWin ? 1 : 0), bot: s.bot + (botWin ? 1 : 0) }));
    setPlayed((p) => [...p, { round, youCut, outcome: o }]);
    setTookX(x);
    setPhase("reveal");
  };

  const lock = (m: number) => {
    setMask(m);
    setPhase("bot-choose");
    timer.current = setTimeout(() => settle(m, botChoose(grades, m)), 1700);
  };

  const nextRound = () => {
    if (round === 1) return setPhase("done");
    setRound(1);
    setGrades(deal());
    setOpened([]);
    setMask(0);
    setPhase("look");
  };
  const restart = () => {
    clearTimeout(timer.current);
    setRound(0);
    setGrades(deal());
    setOpened([]);
    setMask(0);
    setScore({ you: 0, bot: 0 });
    setPlayed([]);
    setPhase("look");
  };

  const last = played[played.length - 1];
  const chooserBox = tookX ? "X" : "Y";
  const cutterBox = tookX ? "Y" : "X";
  const winningBox = last?.outcome === 1 ? cutterBox : last?.outcome === 2 ? chooserBox : null;
  const xs = maskToIdx(mask);
  const ys = ALL.filter((i) => !xs.includes(i));

  return (
    <div className="practice">
      <div className="practice-slip" data-testid="practice-label">
        <b>PRACTICE · NOT ENCRYPTED</b>
        <span>Same rules, played in your browser against a bot. Nothing is sealed, signed or sent anywhere.</span>
        <button className="btn link" onClick={() => go("landing")}>
          leave
        </button>
      </div>
      <Scoreboard
        practice
        left={
          <>
            <div className="sb-line">practice table</div>
            <div className="sb-big">{phase === "done" ? "done" : `${round + 1} of 2`}</div>
            <div className="sb-line">rounds</div>
          </>
        }
        a={{ name: "You", score: score.you, you: true }}
        b={{ name: "Bot", score: score.bot, you: false }}
        role={youCut ? "cutter" : "chooser"}
      />

      {phase === "look" && (
        <section className="table-section">
          <div className="section-head">
            <h2>
              {youCut ? (
                <>You cut this round. Open your three crates first.</>
              ) : (
                <>Roles swap: the bot cuts and you choose. Open your three crates.</>
              )}
            </h2>
            <button className="btn" data-testid="practice-open" onClick={openAll} disabled={allOpen}>
              {allOpen ? "Your crates are open" : "Lift my lids"}
            </button>
            <div className="hint">
              {youCut
                ? "Only you see these three grades (0 to 15). Next you split all six crates into two boxes of three; the bot takes the box it likes and you keep the other. The higher middle grade wins."
                : mask
                  ? "The bot has split the crates. Open yours, then take the box you think has the higher middle grade."
                  : "The bot is looking at its three crates and splitting…"}
            </div>
          </div>
          <TableSides crateFor={crateFor} onCrate={openCrate} highlight={youCut ? "cutter" : "chooser"} />
        </section>
      )}

      {phase === "split" && (
        <section className="action cutter-action">
          <div className="section-head">
            <h2>
              You cut. Split all six crates into two boxes of three.
            </h2>
            <div className="hint">Click three crates to fill Box X, or drag three onto either box. The remaining crates fill the other box automatically. The bot then takes one box, so try to make both boxes look equally good from its side.</div>
          </div>
          <SplitBoard crateFor={crateFor} onLock={lock} />
        </section>
      )}

      {phase === "bot-choose" && (
        <section className="action wait">
          <div className="wait-note">
            <span className="pencil-dots" aria-hidden />
            <h2>The bot is weighing the two boxes.</h2>
            <div className="hint">It can read crates 3–5 and nothing else, just like a real Chooser.</div>
          </div>
          <BoxesView mask={mask} crateFor={crateFor} stamp={<Stamp tone="red" size="sm" sound>SPLIT LOCKED</Stamp>} />
        </section>
      )}

      {phase === "choose" && (
        <section className="action chooser-action">
          <div className="section-head">
            <h2>
              You choose. Take Box X or Box Y.
            </h2>
            <div className="hint">You can read your three grades. The bot's three stay sealed. The box with the higher middle grade wins the round.</div>
          </div>
          <ChooseBoard mask={mask} crateFor={crateFor} onTake={(x) => settle(mask, x)} />
        </section>
      )}

      {phase === "reveal" && last && (
        <section className="verdict">
          <div className="verdict-top">
            <div className="verdict-tag paper">
              <Stamp tone={last.outcome === 0 ? "ink" : last.outcome === 1 ? "red" : "blue"} size="lg" testId="practice-verdict" sound sub={`Box X middle grade ${boxMedian(grades, xs)} · Box Y middle grade ${boxMedian(grades, ys)}`}>
                {last.outcome === 0 ? `ROUND ${round + 1} TIE` : (last.outcome === 1) === youCut ? `YOU WIN ROUND ${round + 1}` : `BOT WINS ROUND ${round + 1}`}
              </Stamp>
              <p className="verdict-note">
                {youCut
                  ? `The bot took Box ${chooserBox}. You kept Box ${cutterBox}.`
                  : `You took Box ${chooserBox}. The bot kept Box ${cutterBox}.`}{" "}
                {winningBox ? `Box ${winningBox} scores a point for the higher middle grade.` : "The middle grades are equal, so neither player scores."}{" "}
                Practice reveals all six grades. On chain, only the outcome becomes public.
              </p>
            </div>
          </div>
          <BoxesView mask={mask} crateFor={crateFor} picked={chooserBox} winner={winningBox} />
          <div className="cta-row">
            <button className="btn cut big" data-testid="practice-next" onClick={nextRound}>
              {round === 0 ? "Deal round 2 · swap roles" : "See the match result"}
            </button>
          </div>
        </section>
      )}

      {phase === "done" && (
        <section className="verdict done">
          <div className={`final-tag paper ${score.you === score.bot ? "draw" : "win"}`} data-testid="practice-result">
            <span className="final-main">{score.you === score.bot ? "MATCH DRAW" : score.you > score.bot ? "YOU WIN THE MATCH" : "THE BOT WINS THE MATCH"}</span>
            <small>
              {score.you} : {score.bot}
            </small>
          </div>
          <p className="pencil center">That is the whole game. On the real table the grades are sealed by the contract and the other player is a person.</p>
          <div className="cta-row">
            <button className="btn" onClick={restart}>
              Practice again
            </button>
            <button className="btn choose big" onClick={() => go("chain")}>
              Play the sealed version
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
