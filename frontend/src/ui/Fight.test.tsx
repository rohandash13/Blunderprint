// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Chess } from "chess.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BOSSES } from "../fight/bosses";
import type { Example } from "../types";
import { Fight } from "./Fight";

const mocks = vi.hoisted(() => ({ board: null as any }));
vi.mock("react-chessboard", () => ({
  Chessboard: (props: any) => {
    mocks.board = props;
    return <div aria-label="Board">{props.position}</div>;
  },
}));

const FOG = "2R5/5Qpk/4r2p/3r2q1/4p3/4P3/3N1PPb/1R3K2 b - - 0 34";
const after = (fen: string, ...moves: string[]) => {
  const c = new Chess(fen);
  moves.forEach((m) => c.move(m));
  return c.fen();
};
const example = (over: Partial<Example> = {}): Example => ({
  gameId: "g", ply: 67, fen: FOG, played: "e6f6", best: "g5g4", cpl: 395, pPlayed: 0.4, pv: [],
  level: "deep", kind: "positional", severity: "blunder", difficultyElo: 2000, ...over,
});
/** The live engine's scores for this position, for the side to move. */
const scores: Record<string, { bestUci: string; scoreCp: number }> = {
  [FOG]: { bestUci: "g5e5", scoreCp: -16 },
  [after(FOG, "Rf6")]: { bestUci: "f7g8", scoreCp: 395 },
  [after(FOG, "Rg6")]: { bestUci: "f7g8", scoreCp: 9999 },
  [after(FOG, "Qg4")]: { bestUci: "f7g8", scoreCp: 53 },
  [after(FOG, "Qf5")]: { bestUci: "f7g8", scoreCp: 114 },
};
const analyze = vi.fn(async (fen: string) => scores[fen] ?? null);
const onLeave = vi.fn();
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

const open = (examples = [example()], wait: (ms: number) => Promise<void> = tick) =>
  render(<Fight boss={BOSSES.positional} examples={examples} count={107} analyze={analyze} onLeave={onLeave} wait={wait} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const spoken = () => screen.getByRole("status").textContent ?? "";
const phase = () => document.querySelector(".fight")!.getAttribute("data-phase");
const reach = (p: string) => waitFor(() => expect(phase()).toBe(p));
const type = (text: string) => {
  fireEvent.change(screen.getByLabelText("Your move"), { target: { value: text } });
  press("Attack");
};
async function begin(examples?: Example[]) {
  open(examples);
  press("Face The Fog");
  await reach("aiming");
}

beforeEach(() => {
  analyze.mockClear();
  analyze.mockImplementation(async (fen: string) => scores[fen] ?? null);
  onLeave.mockClear();
  localStorage.clear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("introduces the boss before any board appears", () => {
  open();
  expect(screen.getByRole("heading", { name: "The Fog" })).toBeTruthy();
  expect(spoken()).toContain("I am The Fog.");
  expect(screen.queryByLabelText("Board")).toBeNull();
});

it("replays the recorded blunder and its punishment without moving the real pieces or leaking the answer", async () => {
  const seen: string[] = [];
  open([example()], async () => {
    await tick();
    seen.push(...[...document.querySelectorAll("[data-ghost]")].map((g) => g.getAttribute("data-ghost")!));
    await tick();
  });
  press("Face The Fog");
  await reach("aiming");
  expect([...new Set(seen)]).toEqual(["e6f6", "f7g8"]);
  expect(document.querySelector("[data-ghost]")).toBeNull();
  expect(mocks.board.position).toBe(FOG);
  expect(spoken()).toBe("The Fog: Rook to f6. You played this in your real game. Queen to g8, check. Let's see if you've learned.");
});

it("shows only the recorded move when the engine can't say how it is punished", async () => {
  analyze.mockResolvedValue(null as never);
  await begin();
  expect(spoken()).toBe("The Fog: Rook to f6. You played this in your real game. Let's see if you've learned.");
});

it("wins the fight with a typed good move", async () => {
  await begin();
  type("queen g4");
  await reach("won");
  expect(screen.getByRole("img", { name: "Boss health 0 of 1" })).toBeTruthy();
  expect(spoken()).toContain("Queen to g4. Your queen now guards the rook on e6");
  press("Back to profile");
  expect(onLeave).toHaveBeenCalledOnce();
});

it("answers a bad move on the board, takes a life, and lets the player take it back", async () => {
  await begin();
  type("rook g6");
  await reach("countered");
  expect(mocks.board.position).toBe(after(FOG, "Rg6", "Qg8"));
  expect(spoken()).toContain("Queen to g8, checkmate.");
  expect(spoken()).toContain("2 lives left.");
  expect(screen.getByRole("img", { name: "2 of 3 lives" })).toBeTruthy();
  press("Take it back");
  expect(phase()).toBe("aiming");
  expect(mocks.board.position).toBe(FOG);
});

it("accepts the next move without pressing Take it back first", async () => {
  await begin();
  type("queen f5");
  await reach("scratch");
  type("queen g4");
  await reach("won");
});

it("sends typed, dragged and clicked moves down the same path", async () => {
  await begin();
  act(() => void expect(mocks.board.onPieceDrop("e6", "g6", "bR")).toBe(true));
  await reach("countered");
  press("Take it back");
  act(() => mocks.board.onSquareClick("g5"));
  act(() => mocks.board.onSquareClick("g4"));
  await reach("won");
});

it("changes nothing on an illegal move, and says so", async () => {
  await begin();
  const calls = analyze.mock.calls.length;
  act(() => void expect(mocks.board.onPieceDrop("e6", "a1", "bR")).toBe(false));
  type("queen h1");
  expect(phase()).toBe("aiming");
  expect(mocks.board.position).toBe(FOG);
  expect(analyze).toHaveBeenCalledTimes(calls);
  expect(spoken()).toContain("isn't a legal move");
  expect(screen.getByRole("img", { name: "3 of 3 lives" })).toBeTruthy();
});

it("asks which piece when two can make the move, and plays the chosen one", async () => {
  await begin();
  type("rook d6");
  expect(phase()).toBe("aiming");
  expect(spoken()).toContain("Which rook, the one on d5 or e6?");
  scores[after(FOG, "Red6")] = { bestUci: "f7g8", scoreCp: 243 };
  press("The one on e6");
  await reach("countered");
});

it("takes the move back without a penalty when the engine is down", async () => {
  await begin();
  analyze.mockResolvedValue(null as never);
  type("queen f6");
  await reach("unknown");
  expect(spoken()).toContain("I can't check that one right now.");
  expect(screen.getByRole("img", { name: "3 of 3 lives" })).toBeTruthy();
});

it("offers the answer only after three hints, and a shown answer does no damage", async () => {
  await begin([example(), example({ ply: 68 })]);
  for (let i = 0; i < 3; i++) {
    expect(screen.queryByRole("button", { name: "Show me the move" })).toBeNull();
    press(/^Hint/);
  }
  press("Show me the move");
  expect(phase()).toBe("revealed");
  expect(mocks.board.position).toBe(after(FOG, "Qg4"));
  expect(screen.getByRole("img", { name: "Boss health 2 of 2" })).toBeTruthy();
  press("Next round");
  await reach("aiming");
  type("queen g4");
  await reach("hit");
  press("Finish");
  expect(phase()).toBe("ended");
  expect(spoken()).toContain("1 position left");
});

it("ends after three counters and restarts clean", async () => {
  await begin();
  for (const button of ["Take it back", "Take it back", "Continue"]) {
    type("rook g6");
    await reach("countered");
    press(button);
  }
  expect(phase()).toBe("lost");
  press("Try again");
  expect(phase()).toBe("intro");
  press("Face The Fog");
  await reach("aiming");
  expect(screen.getByRole("img", { name: "3 of 3 lives" })).toBeTruthy();
});

it("drops an engine answer that arrives after the player has left the move", async () => {
  await begin();
  let answer!: (v: null) => void;
  analyze.mockImplementation(() => new Promise((r) => (answer = r)) as never);
  type("queen f6");
  await act(tick);
  expect(phase()).toBe("resolving");
  press("Restart");
  await act(async () => {
    answer(null);
    await tick();
  });
  expect(phase()).toBe("intro");
});

it("remembers the classic pieces choice, and keeps sound off until asked", async () => {
  await begin();
  expect(mocks.board.customPieces).toBeTruthy();
  expect(screen.getByRole("button", { name: "Sound" }).getAttribute("aria-pressed")).toBe("false");
  press("Classic pieces");
  expect(mocks.board.customPieces).toBeUndefined();
  cleanup();
  await begin();
  expect(mocks.board.customPieces).toBeUndefined();
});
