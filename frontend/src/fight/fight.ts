import type { Outcome } from "./judge";

/**
 * intro → replay → aiming → resolving → hit | scratch | unknown | countered | revealed → next round or another try.
 * "won" needs every round hit; "ended" means the rounds ran out with the boss still standing.
 */
export type Phase =
  | "intro" | "replay" | "aiming" | "resolving"
  | "hit" | "scratch" | "unknown" | "countered" | "revealed"
  | "won" | "lost" | "ended";

export interface FightState {
  phase: Phase;
  rounds: number;
  round: number;
  /** Boss segments left; one per round. */
  health: number;
  lives: number;
  /** Counts attacks and restarts, so a late engine answer can be told from the current one. */
  turn: number;
}

export type FightAction =
  /** The entrance, replay or result has been shown. */
  | { type: "next" }
  | { type: "attack" }
  | { type: "resolve"; turn: number; outcome: Outcome }
  | { type: "reveal" }
  | { type: "restart" };

export const LIVES = 3;

export function newFight(rounds: number, turn = 0): FightState {
  if (!Number.isInteger(rounds) || rounds < 1) throw new Error("a fight needs at least one position");
  return { phase: "intro", rounds, round: 0, health: rounds, lives: LIVES, turn };
}

function resolve(s: FightState, outcome: Outcome): FightState {
  switch (outcome) {
    case "hit": {
      const health = s.health - 1;
      return { ...s, health, phase: health === 0 ? "won" : "hit" };
    }
    case "counter":
      return { ...s, lives: s.lives - 1, phase: "countered" };
    default:
      return { ...s, phase: outcome };
  }
}

function next(s: FightState): FightState {
  switch (s.phase) {
    case "intro":
      return { ...s, phase: "replay" };
    case "replay":
    case "scratch":
    case "unknown":
      return { ...s, phase: "aiming" };
    case "countered":
      return { ...s, phase: s.lives === 0 ? "lost" : "aiming" };
    case "hit":
    case "revealed":
      return s.round + 1 < s.rounds ? { ...s, round: s.round + 1, phase: "replay" } : { ...s, phase: "ended" };
    default:
      return s;
  }
}

/** Returns the same object when an action doesn't apply, so callers can tell a move was not accepted. */
export function fightReducer(s: FightState, a: FightAction): FightState {
  switch (a.type) {
    case "next":
      return next(s);
    case "attack":
      return s.phase === "aiming" ? { ...s, phase: "resolving", turn: s.turn + 1 } : s;
    case "resolve":
      return s.phase === "resolving" && a.turn === s.turn ? resolve(s, a.outcome) : s;
    case "reveal":
      return s.phase === "aiming" ? { ...s, phase: "revealed" } : s;
    case "restart":
      return newFight(s.rounds, s.turn + 1);
  }
}
