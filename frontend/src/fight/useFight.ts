import { Chess } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { describeMove } from "../chess/facts";
import { parseMove } from "../chess/moveParse";
import { uciOf } from "../chess/verdict";
import { hintLadder } from "../coach/hints";
import type { Example } from "../types";
import type { Boss } from "./bosses";
import { ambiguousMoves } from "./candidates";
import { fightReducer, newFight, type FightAction, type FightState, type Phase } from "./fight";
import { judgeMove, terminalAfter } from "./judge";
import { endLine, entranceLine, outcomeLines, replayLine, type Line } from "./lines";
import { reasonFor } from "./reasons";

export interface Evaluation {
  bestUci: string | null;
  scoreCp: number;
}
export type Analyze = (fen: string) => Promise<Evaluation | null>;

/** Moments the scene and sound react to. */
export type Cue = { type: "entrance" | "move" | "hit" | "scratch" | "counter" | "won" } | { type: "strike"; square: string };

/** A see-through piece acting out a move while the real pieces stay put. */
export interface Ghost {
  fen: string;
  uci: string;
}

export interface FightView {
  fen: string;
  /** The move on the board, to highlight. */
  shown: { uci: string; by: "player" | "boss" } | null;
  ghosts: Ghost[];
  lines: Line[];
  /** What the player just said or played. */
  heard: string | null;
  choices: { uci: string; label: string }[];
  hints: number;
}

interface Options {
  boss: Boss;
  examples: Example[];
  analyze: Analyze;
  onCue(cue: Cue): void;
  wait?: (ms: number) => Promise<void>;
}

const REPLY_WAIT_MS = 2500;
const HINTS = 3;
/** Result phases where the player may simply make the next move instead of pressing the button first. */
const RETRY = new Set<Phase>(["replay", "scratch", "unknown", "countered"]);

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
const spoken = (fen: string, uci: string) => capital(describeMove(fen, uci)?.spoken ?? uci);
const afterMove = (fen: string, uci: string) => describeMove(fen, uci)?.fenAfter ?? fen;
const coach = (text: string): Line[] => [{ who: "coach", text }];

export function useFight({ boss, examples, analyze, onCue, wait = pause }: Options) {
  const latest = useRef({ analyze, onCue, wait });
  latest.current = { analyze, onCue, wait };

  const blank = (round: number): FightView => ({
    fen: examples[round].fen, shown: null, ghosts: [], lines: [], heard: null, choices: [], hints: 0,
  });
  const [state, setState] = useState<FightState>(() => newFight(examples.length));
  const [view, setView] = useState<FightView>(() => ({ ...blank(0), lines: [entranceLine(boss, examples.length)] }));
  const stateRef = useRef(state);
  const viewRef = useRef(view);
  /** Bumped whenever a running sequence (replay, attack) must stop: skipped, replaced, restarted or unmounted. */
  const sequence = useRef(0);
  const scores = useRef(new Map<string, Promise<Evaluation | null>>());

  const send = (action: FightAction): boolean => {
    const next = fightReducer(stateRef.current, action);
    const accepted = next !== stateRef.current;
    stateRef.current = next;
    setState(next);
    return accepted;
  };
  const show = (patch: Partial<FightView>) => {
    viewRef.current = { ...viewRef.current, ...patch };
    setView(viewRef.current);
  };
  /** Starts a sequence; its steps run only while `live()` holds. */
  const start = () => {
    const mine = ++sequence.current;
    return () => sequence.current === mine;
  };

  /** Successful answers are kept; a failed one is asked again next time. */
  const evaluate = (fen: string): Promise<Evaluation | null> => {
    const known = scores.current.get(fen);
    if (known) return known;
    const asked = latest.current
      .analyze(fen)
      .catch(() => null)
      .then((r) => {
        if (!r) scores.current.delete(fen);
        return r;
      });
    scores.current.set(fen, asked);
    return asked;
  };
  const prepare = async (round: number) => {
    const ex = examples[round];
    if (!ex) return;
    await Promise.all([evaluate(ex.fen), evaluate(afterMove(ex.fen, ex.played))]);
  };

  useEffect(() => {
    latest.current.onCue({ type: "entrance" });
    void prepare(0);
    return () => void sequence.current++;
    // once per fight: the parent mounts a new Fight for other positions
  }, []);

  async function replay() {
    const live = start();
    const { round } = stateRef.current;
    const ex = examples[round];
    show({ ...blank(round), ghosts: [{ fen: ex.fen, uci: ex.played }] });
    const after = afterMove(ex.fen, ex.played);
    const [answer] = await Promise.all([
      Promise.race([evaluate(after), latest.current.wait(REPLY_WAIT_MS).then(() => null)]),
      latest.current.wait(900),
    ]);
    if (!live()) return;
    const reply = answer?.bestUci && describeMove(after, answer.bestUci) ? answer.bestUci : null;
    show({
      lines: [replayLine(boss, ex.fen, ex.played, reply, round)],
      ghosts: [...viewRef.current.ghosts, ...(reply ? [{ fen: after, uci: reply }] : [])],
    });
    await latest.current.wait(1900);
    if (!live()) return;
    show({ ghosts: [] });
    send({ type: "next" });
    void prepare(0).then(() => prepare(round + 1));
  }

  /** The result has been seen: next round, another try, or the end. */
  function advance() {
    const from = stateRef.current.phase;
    if (from === "resolving" || !send({ type: "next" })) return;
    start(); // stops a replay being skipped
    const { phase, round, health } = stateRef.current;
    if (phase === "replay") return void replay();
    if (phase === "aiming") {
      if (from !== "replay") return show({ ...blank(round), hints: viewRef.current.hints });
      const ex = examples[round];
      const lines = viewRef.current.lines;
      return show({ ghosts: [], lines: lines.length ? lines : [replayLine(boss, ex.fen, ex.played, null, round)] });
    }
    if (phase === "lost" || phase === "ended") show({ lines: [endLine(boss, phase, health)] });
  }

  /** The one way a move enters the fight, however it was made. False when it was not accepted. */
  function attack(uci: string): boolean {
    if (RETRY.has(stateRef.current.phase) && stateRef.current.lives > 0) advance();
    if (stateRef.current.phase !== "aiming" || !describeMove(viewRef.current.fen, uci)) return false;
    send({ type: "attack" });
    void resolve(uci, stateRef.current.turn);
    return true;
  }

  async function resolve(uci: string, turn: number) {
    const live = start();
    const { onCue: cue, wait: rest } = latest.current;
    const { round } = stateRef.current;
    const ex = examples[round];
    const after = afterMove(ex.fen, uci);
    show({ fen: after, shown: { uci, by: "player" }, ghosts: [], lines: [], choices: [], heard: spoken(ex.fen, uci) });
    cue({ type: "move" });
    const end = terminalAfter(ex.fen, uci);
    const [before, answer] = await Promise.all([evaluate(ex.fen), end ? null : evaluate(after), rest(600)]);
    if (!live()) return;

    const engineBest = before?.bestUci ?? null;
    const reply = answer?.bestUci ?? null;
    const outcome = judgeMove({
      uci, engineBest, recordedBest: ex.best, before: before?.scoreCp ?? null, after: end ?? answer?.scoreCp ?? null,
    });
    if (outcome === "hit") {
      cue({ type: "strike", square: uci.slice(2, 4) });
      await rest(400);
    } else if (outcome === "counter") {
      cue({ type: "counter" });
      await rest(350);
      if (live() && reply) show({ fen: afterMove(after, reply), shown: { uci: reply, by: "boss" } });
    } else if (outcome === "scratch") cue({ type: "scratch" });
    if (!live()) return;

    send({ type: "resolve", turn, outcome });
    const said = outcomeLines(boss, { fen: ex.fen, uci, outcome, reply, played: ex.played, engineBest, round });
    if (outcome === "hit") {
      const won = stateRef.current.phase === "won";
      cue({ type: won ? "won" : "hit" });
      await rest(600);
      if (live()) show({ lines: won ? [said[1], endLine(boss, "won", 0)] : said });
    } else show({ lines: said });
  }

  /** Typed or spoken words. Anything that isn't exactly one legal move changes nothing. */
  function submit(text: string) {
    const words = text.trim();
    const { phase, lives } = stateRef.current;
    if (!words) return;
    if (RETRY.has(phase) && lives > 0) advance();
    if (stateRef.current.phase !== "aiming") return;
    const { fen } = viewRef.current;
    const move = parseMove(fen, words);
    if (move) return void attack(uciOf(move));
    const several = ambiguousMoves(fen, words).sort((a, b) => a.from.localeCompare(b.from));
    if (several.length) {
      const from = several.map((m) => m.from);
      const piece = describeMove(fen, uciOf(several[0]))!.piece;
      return show({
        heard: capital(words),
        lines: coach(`Which ${piece}, the one on ${from.slice(0, -1).join(", ")} or ${from.at(-1)}?`),
        choices: several.map((m) => ({ uci: uciOf(m), label: `The one on ${m.from}` })),
      });
    }
    show({
      heard: capital(words),
      choices: [],
      lines: coach("That isn't a legal move here, so nothing happened. Name a piece and a square, like knight f3."),
    });
  }

  function hint() {
    if (RETRY.has(stateRef.current.phase) && stateRef.current.lives > 0) advance();
    const { hints } = viewRef.current;
    if (stateRef.current.phase !== "aiming" || hints >= HINTS) return;
    const ex = examples[stateRef.current.round];
    show({ hints: hints + 1, choices: [], heard: null, lines: coach(hintLadder(ex.fen, ex.best)[hints]) });
  }

  /** After three hints the round is given up; after a loss it only shows the move. */
  function reveal() {
    const { phase, round } = stateRef.current;
    if (phase !== "lost" && (viewRef.current.hints < HINTS || !send({ type: "reveal" }))) return;
    const ex = examples[round];
    show({
      fen: afterMove(ex.fen, ex.best),
      shown: { uci: ex.best, by: "player" },
      choices: [],
      heard: null,
      lines: coach(`${spoken(ex.fen, ex.best)}. ${reasonFor(ex.fen, ex.best) ?? "That was the strongest move here."}`),
    });
  }

  function restart() {
    start();
    send({ type: "restart" });
    show({ ...blank(0), lines: [entranceLine(boss, examples.length)] });
    latest.current.onCue({ type: "entrance" });
  }

  const actions = { advance, attack, submit, hint, reveal, restart };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const call = useCallback(<K extends keyof typeof actions>(k: K) => ((...a: never[]) => (actionsRef.current[k] as (...a: never[]) => unknown)(...a)) as (typeof actions)[K], []);
  const stable = useMemo(
    () => ({ advance: call("advance"), attack: call("attack"), submit: call("submit"), hint: call("hint"), reveal: call("reveal"), restart: call("restart") }),
    [call],
  );
  return { state, view, example: examples[state.round], side: new Chess(examples[state.round].fen).turn(), hintsLeft: HINTS - view.hints, actions: stable };
}
