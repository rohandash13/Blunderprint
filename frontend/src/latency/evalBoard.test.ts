import { describe, expect, it } from "vitest";
import { evalBoard } from "./evalBoard";

describe("evalBoard", () => {
  it("gives the eval harness the visible board and the drill's position, game move and best move", () => {
    const drill = { example: { fen: "drill-fen", played: "g1e2", best: "c4f7", gameId: "g", ply: 5 }, solved: false };
    expect(evalBoard("board-fen", drill)).toEqual({
      fen: "board-fen",
      drill: { fen: "drill-fen", played: "g1e2", best: "c4f7" },
    });
  });

  it("reports no drill when none is open", () => {
    expect(evalBoard("board-fen", null)).toEqual({ fen: "board-fen", drill: null });
  });
});
