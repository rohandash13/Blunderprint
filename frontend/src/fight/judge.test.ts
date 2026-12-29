import { describe, expect, it } from "vitest";
import { judgeMove, outcomeOfDrop, terminalAfter } from "./judge";

/** Black to move, from a real game; the player's mistake was Rf6. Scores are the live engine's. */
const FOG = "2R5/5Qpk/4r2p/3r2q1/4p3/4P3/3N1PPb/1R3K2 b - - 0 34";
const at = (uci: string, after: number | null) =>
  judgeMove({ uci, engineBest: "g5e5", recordedBest: "g5g4", before: -16, after });

describe("outcomeOfDrop", () => {
  it("counts under 5 points as a hit, 5 to under 10 as a scratch, 10 or more as countered", () => {
    expect([0.0499, 0.05, 0.0999, 0.1, 0.6].map(outcomeOfDrop)).toEqual(["hit", "scratch", "scratch", "counter", "counter"]);
  });
  it("is not moved across a boundary by floating-point noise", () => {
    expect(outcomeOfDrop(0.55 - 0.5)).toBe("scratch");
    expect(outcomeOfDrop(0.6 - 0.5)).toBe("counter");
  });
});

describe("judgeMove", () => {
  it("judges the demo position's moves as the spec says", () => {
    const moves: [string, number][] = [
      ["e6e7", 28], ["g5e5", 67], ["g5e7", 92], ["g5f5", 114], ["g5f6", 184], ["e6f6", 395], ["e6g6", 9999],
    ];
    expect(moves.map(([uci, after]) => at(uci, after))).toEqual([
      "hit", "hit", "scratch", "scratch", "counter", "counter", "counter",
    ]);
  });
  it("always accepts the engine's and the report's best move, even without a score", () => {
    expect(at("g5g4", 400)).toBe("hit");
    expect(at("g5e5", null)).toBe("hit");
  });
  it("cannot judge another move without both scores", () => {
    expect(at("e6e7", null)).toBe("unknown");
    expect(judgeMove({ uci: "e6e7", engineBest: null, recordedBest: "g5g4", before: null, after: 28 })).toBe("unknown");
  });
  it("reads the score after the move from the opponent's side", () => {
    const from = (before: number, after: number) => judgeMove({ uci: "a1a2", engineBest: "b1b2", recordedBest: "c1c2", before, after });
    expect(from(300, -300)).toBe("hit"); // the opponent is still 300 worse
    expect(from(300, 300)).toBe("counter");
    expect(from(9998, -9997)).toBe("hit"); // still mating
    expect(from(-9998, 9997)).toBe("hit"); // already lost: nothing was thrown away
  });
  it("scores a finished game without the engine", () => {
    const end = (before: number, after: "mate" | "draw") => judgeMove({ uci: "a1a2", engineBest: null, recordedBest: "c1c2", before, after });
    expect(end(500, "mate")).toBe("hit");
    expect(end(0, "draw")).toBe("hit");
    expect(end(900, "draw")).toBe("counter");
  });
});

describe("terminalAfter", () => {
  it("spots checkmate and stalemate, and nothing else", () => {
    expect(terminalAfter("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8")).toBe("mate");
    expect(terminalAfter("7k/8/8/6Q1/8/8/8/K7 w - - 0 1", "g5g6")).toBe("draw");
    expect(terminalAfter(FOG, "e6f6")).toBeNull();
  });
});
