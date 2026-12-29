import { Chess } from "chess.js";
import { sameMove } from "../chess/verdict";

export type Outcome = "hit" | "scratch" | "counter" | "unknown";

export interface MoveToJudge {
  uci: string;
  engineBest: string | null;
  /** The report's best move, from a deeper search than the live engine runs. */
  recordedBest: string;
  /** Centipawns for the player before the move. */
  before: number | null;
  /** Centipawns for the opponent, who is to move, or how the move ended the game. */
  after: number | "mate" | "draw" | null;
}

const SCRATCH = 0.05;
const COUNTER = 0.1;
/** Absorbs floating-point noise so an exact 5 or 10 point drop lands on the right side. */
const EPSILON = 1e-9;

/** Same curve as the backend's WinChance. */
function winChance(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

export function outcomeOfDrop(drop: number): Outcome {
  if (drop < SCRATCH - EPSILON) return "hit";
  return drop < COUNTER - EPSILON ? "scratch" : "counter";
}

export function judgeMove({ uci, engineBest, recordedBest, before, after }: MoveToJudge): Outcome {
  if (after === "mate" || sameMove(uci, recordedBest) || (engineBest && sameMove(uci, engineBest))) return "hit";
  if (before === null || after === null) return "unknown";
  return outcomeOfDrop(winChance(before) - winChance(after === "draw" ? 0 : -after));
}

/** How the move ends the game, or null when play goes on and the engine should score it. */
export function terminalAfter(fen: string, uci: string): "mate" | "draw" | null {
  const chess = new Chess(fen);
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? "q" });
  if (chess.isCheckmate()) return "mate";
  return chess.isDraw() ? "draw" : null;
}
