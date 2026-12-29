import { expect, it } from "vitest";
import { reasonFor } from "./reasons";

const FOG = "2R5/5Qpk/4r2p/3r2q1/4p3/4P3/3N1PPb/1R3K2 b - - 0 34";

it("names the loose piece a move guards", () => {
  expect(reasonFor(FOG, "g5g4")).toBe("Your queen now guards the rook on e6, which was hanging.");
});
it("names the piece a move rescues", () => {
  expect(reasonFor(FOG, "e6e7")).toBe("Your rook was hanging on e6. On e7 it's safe.");
});
it("says nothing when it can't prove a reason", () => {
  expect(reasonFor(FOG, "h6h5")).toBeNull();
  expect(reasonFor("4k3/8/8/8/8/8/4P3/4K3 w - - 0 1", "e2e4")).toBeNull();
});
it("does not call a piece guarded when a cheaper piece attacks it", () => {
  // Black pawn attacks the white rook on d4; Ke3 only defends it.
  expect(reasonFor("4k3/8/8/4p3/3R4/8/4K3/8 w - - 0 1", "e2e3")).toBeNull();
});
it("does not count a pinned piece as a guard", () => {
  // Ne2-c3 would guard the bishop on d5, but Bb4 pins the knight to the king on e1.
  expect(reasonFor("3rk3/8/8/3B4/1b6/8/4N3/4K3 w - - 0 1", "e2c3")).toBeNull();
});
it("does not call a piece rescued when it is still loose on its new square", () => {
  expect(reasonFor("r3k3/8/8/8/R7/8/8/4K3 w - - 0 1", "a4a5")).toBeNull();
});
it("states checkmate when it is", () => {
  expect(reasonFor("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8")).toBe("That's checkmate.");
});
it("does not call a piece hanging when its only attacker is pinned", () => {
  // The knight on c6 can't take on d4: Bb5 pins it to the king.
  expect(reasonFor("4k3/8/2n5/1B6/3R4/8/8/7K w - - 0 1", "d4g4")).toBeNull();
});
