import { describe, expect, it } from "vitest";
import { fightReducer as step, newFight, type FightAction, type FightState } from "./fight";
import type { Outcome } from "./judge";

const run = (s: FightState, ...as: FightAction[]) => as.reduce(step, s);
const aim = (rounds: number) => run(newFight(rounds), { type: "next" }, { type: "next" });
const play = (s: FightState, outcome: Outcome) => {
  const t = step(s, { type: "attack" });
  return step(t, { type: "resolve", turn: t.turn, outcome });
};

describe("fight", () => {
  it("opens with the entrance, then the replay, then waits for a move", () => {
    const s = newFight(3);
    expect(s).toMatchObject({ phase: "intro", rounds: 3, round: 0, health: 3, lives: 3 });
    expect(step(s, { type: "next" }).phase).toBe("replay");
    expect(aim(3).phase).toBe("aiming");
  });
  it.each([1, 3, 5])("is won by hitting every one of %i rounds", (n) => {
    let s = aim(n);
    for (let i = 0; i < n; i++) {
      s = play(s, "hit");
      expect(s.health).toBe(n - i - 1);
      if (i < n - 1) s = run(s, { type: "next" }, { type: "next" });
    }
    expect(s.phase).toBe("won");
    expect(s.lives).toBe(3);
  });
  it("loses a life only on a counter", () => {
    for (const o of ["scratch", "unknown"] as const) {
      const s = play(aim(2), o);
      expect(s).toMatchObject({ phase: o, lives: 3, health: 2, round: 0 });
      expect(step(s, { type: "next" }).phase).toBe("aiming");
    }
    const c = play(aim(2), "counter");
    expect(c).toMatchObject({ phase: "countered", lives: 2, health: 2 });
    expect(step(c, { type: "next" })).toMatchObject({ phase: "aiming", round: 0 });
  });
  it("is lost with the last life, after the counter has been shown", () => {
    let s = aim(2);
    for (let i = 0; i < 2; i++) s = step(play(s, "counter"), { type: "next" });
    s = play(s, "counter");
    expect(s).toMatchObject({ phase: "countered", lives: 0 });
    expect(step(s, { type: "next" }).phase).toBe("lost");
  });
  it("ignores moves unless it is waiting for one", () => {
    const busy = step(aim(2), { type: "attack" });
    for (const s of [newFight(2), step(newFight(2), { type: "next" }), busy, play(aim(2), "hit")]) {
      expect(step(s, { type: "attack" })).toBe(s);
    }
  });
  it("does not move on while a move is being judged", () => {
    const busy = step(aim(2), { type: "attack" });
    expect(step(busy, { type: "next" })).toBe(busy);
  });
  it("drops an engine answer that belongs to an earlier move or fight", () => {
    const first = step(aim(2), { type: "attack" });
    const again = run(first, { type: "restart" }, { type: "next" }, { type: "next" }, { type: "attack" });
    expect(step(again, { type: "resolve", turn: first.turn, outcome: "counter" })).toBe(again);
  });
  it("skips a revealed round without damage, so the boss survives", () => {
    const shown = step(aim(2), { type: "reveal" });
    expect(shown).toMatchObject({ phase: "revealed", health: 2, lives: 3 });
    const second = run(shown, { type: "next" }, { type: "next" });
    expect(second).toMatchObject({ phase: "aiming", round: 1 });
    expect(step(play(second, "hit"), { type: "next" })).toMatchObject({ phase: "ended", health: 1 });
  });
  it("reveals only while waiting for a move", () => {
    const busy = step(aim(2), { type: "attack" });
    expect(step(busy, { type: "reveal" })).toBe(busy);
  });
  it("restarts clean", () => {
    const s = step(play(aim(3), "counter"), { type: "restart" });
    expect(s).toMatchObject({ phase: "intro", round: 0, health: 3, lives: 3 });
  });
  it("stays put once it is over", () => {
    const won = play(aim(1), "hit");
    expect(step(won, { type: "next" })).toBe(won);
  });
  it("needs at least one round", () => {
    expect(() => newFight(0)).toThrow();
  });
});
