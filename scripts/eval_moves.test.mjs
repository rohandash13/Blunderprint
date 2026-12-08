// node --test scripts/eval_moves.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveTurn, spoken } from "./eval_moves.mjs";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
// White to move: Bc4 can take f7; knights on c3 and g1 can both reach e2.
const ITALIAN = "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/2N5/PPPP1PPP/R1BQK1NR w KQkq - 2 3";

test("spoken form: piece words, takes, castling", () => {
  assert.equal(spoken(START, "g1f3"), "knight to f3");
  assert.equal(spoken(START, "e2e4"), "pawn to e4");
  assert.equal(spoken(ITALIAN, "c4f7"), "bishop takes f7");
  assert.equal(spoken("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1", "e1g1"), "castle kingside");
});

test("an ambiguous spoken form falls back to SAN", () => {
  assert.equal(spoken(ITALIAN, "g1e2"), "Nge2");
  assert.equal(spoken(ITALIAN, "c3e2"), "Nce2");
});

test("placeholders resolve against the live drill: played = the game mistake, best = the engine move", () => {
  const board = { fen: ITALIAN, drill: { fen: ITALIAN, played: "g1e2", best: "c4f7" } };
  assert.deepEqual(resolveTurn("{played}", board), { text: "Nge2", uci: "g1e2" });
  assert.deepEqual(resolveTurn("Show me {best}", board), { text: "Show me bishop takes f7", uci: "c4f7" });
});

test("{alt} is a legal move on the current board that is neither the best nor the played move", () => {
  const board = { fen: ITALIAN, drill: { fen: ITALIAN, played: "g1e2", best: "c4f7" } };
  const { text, uci } = resolveTurn("What if I play {alt} instead?", board);
  assert.ok(text.startsWith("What if I play ") && text.endsWith(" instead?"));
  assert.notEqual(uci, "g1e2");
  assert.notEqual(uci, "c4f7");
  assert.deepEqual(resolveTurn("What if I play {alt} instead?", board), { text, uci }); // deterministic
});

test("plain turns pass through; a placeholder with no drill is an error, not a guess", () => {
  assert.deepEqual(resolveTurn("Give me a hint.", { fen: START, drill: null }), { text: "Give me a hint." });
  assert.throws(() => resolveTurn("{played}", { fen: START, drill: null }), /no drill/);
});

test("a played move that is not legal in the drill position is reported", () => {
  const board = { fen: START, drill: { fen: START, played: "e2e5", best: "e2e4" } };
  assert.throws(() => resolveTurn("{played}", board), /not legal/);
});
