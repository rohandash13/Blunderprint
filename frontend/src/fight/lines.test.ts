import { describe, expect, it } from "vitest";
import { bossFor, BOSSES } from "./bosses";
import { entranceLine, endLine, outcomeLines, replayLine } from "./lines";

const FOG = "2R5/5Qpk/4r2p/3r2q1/4p3/4P3/3N1PPb/1R3K2 b - - 0 34";
const boss = BOSSES.positional;
const say = (o: Partial<Parameters<typeof outcomeLines>[1]>) =>
  outcomeLines(boss, { fen: FOG, uci: "g5g4", outcome: "hit", reply: "f7g8", played: "e6f6", engineBest: "g5e5", round: 0, ...o });
const text = (ls: { text: string }[]) => ls.map((l) => l.text).join(" ");

describe("bosses", () => {
  it("has The Fog for positional mistakes and nobody yet for the rest", () => {
    expect(bossFor("positional")?.name).toBe("The Fog");
    expect(bossFor("hanging_piece")).toBeNull();
    expect(bossFor("constructor")).toBeNull();
  });
});

describe("replayLine", () => {
  it("names the recorded move and the reply that punishes it", () => {
    expect(replayLine(boss, FOG, "e6f6", "f7g8", 0)).toEqual({
      who: "boss",
      text: "Rook to f6. You played this in your real game. Queen to g8, check. Let's see if you've learned.",
    });
  });
  it("is shorter after the first round, and drops a reply it doesn't have", () => {
    expect(replayLine(boss, FOG, "e6f6", "f7g8", 1).text).toBe("Rook to f6. Another one of yours. Queen to g8, check.");
    expect(replayLine(boss, FOG, "e6f6", null, 1).text).toBe("Rook to f6. Another one of yours.");
  });
  it("never leaks the better move", () => {
    for (const round of [0, 1]) expect(replayLine(boss, FOG, "e6f6", "f7g8", round).text).not.toMatch(/g4|e5/);
  });
});

describe("outcomeLines", () => {
  it("hit: the boss reacts, then the coach gives the checked reason", () => {
    const ls = say({});
    expect(ls.map((l) => l.who)).toEqual(["boss", "coach"]);
    expect(ls[1].text).toBe("Queen to g4. Your queen now guards the rook on e6, which was hanging.");
  });
  it("hit without a provable reason: first choice if it is, otherwise a neutral line", () => {
    expect(say({ uci: "g5e5", engineBest: "g5e5" })[1].text).toMatch(/guards|first choice/);
    expect(say({ uci: "h6h5", engineBest: "h6h5" })[1].text).toBe("Pawn to h5. That's the engine's first choice.");
    expect(say({ uci: "h6h5" })[1].text).toBe("Pawn to h5. That keeps your position together.");
  });
  it("counter: names the reply, and says mate only when it is mate", () => {
    expect(text(say({ uci: "e6g6", outcome: "counter" }))).toContain("Queen to g8, checkmate.");
    const rf6 = text(say({ uci: "e6f6", outcome: "counter" }));
    expect(rf6).toContain("Queen to g8, check.");
    expect(rf6).not.toContain("checkmate");
  });
  it("mentions the real game only for the recorded mistake", () => {
    expect(text(say({ uci: "e6f6", outcome: "counter" }))).toContain("You played this in the real game, too.");
    expect(text(say({ uci: "e6g6", outcome: "counter" }))).not.toContain("real game");
  });
  it("scratch and unknown never claim damage or a chess fact", () => {
    expect(text(say({ uci: "g5f5", outcome: "scratch" }))).toMatch(/stronger/);
    expect(say({ uci: "g5f5", outcome: "unknown" })).toEqual([
      { who: "coach", text: "I can't check that one right now. Try it again, or play another move." },
    ]);
  });
  it("ignores a reply that isn't legal after the move", () => {
    expect(text(say({ uci: "e6f6", outcome: "counter", reply: "a1a8" }))).not.toMatch(/a8/);
  });
});

it("opens and closes the fight", () => {
  expect(entranceLine(boss, 5).text).toContain("5 of your own moves");
  expect(entranceLine(boss, 1).text).toContain("one of your own moves");
  expect(endLine(boss, "won", 0).who).toBe("boss");
  expect(endLine(boss, "ended", 2).text).toContain("2 positions left");
  expect(endLine(boss, "ended", 1).text).toContain("1 position left");
});
