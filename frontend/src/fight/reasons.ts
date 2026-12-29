import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

const NAMES: Record<PieceSymbol, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const VALUES: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

/** The player's pieces that have no defender and that the opponent could legally take if it were their turn. */
function hanging(chess: Chess, side: Color): { square: Square; type: PieceSymbol }[] {
  const [board, , castling, , ...counters] = chess.fen().split(" ");
  const enemy: Color = side === "w" ? "b" : "w";
  const theirs = new Chess([board, enemy, castling, "-", ...counters].join(" ")).moves({ verbose: true });
  return chess
    .board()
    .flat()
    .filter((p) => p !== null)
    .filter((p) => p.color === side && p.type !== "k" && !chess.isAttacked(p.square, side) && theirs.some((m) => m.to === p.square));
}

/** Every legal capture on the square costs the opponent at least as much, by a legal recapture (from `by`, if given). */
function safe(after: Chess, square: Square, by?: Square): boolean {
  const value = VALUES[after.get(square)!.type];
  return after
    .moves({ verbose: true })
    .filter((m) => m.to === square)
    .every((capture) => {
      if (VALUES[capture.piece] < value) return false;
      const next = new Chess(after.fen());
      next.move({ from: capture.from, to: capture.to, promotion: capture.promotion });
      return next.moves({ verbose: true }).some((m) => m.to === square && (!by || m.from === by));
    });
}

/** One reason the move works that is proven on the board, or null. Never a guess. */
export function reasonFor(fen: string, uci: string): string | null {
  const before = new Chess(fen);
  const after = new Chess(fen);
  const move = after.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? "q" });
  if (after.isCheckmate()) return "That's checkmate.";
  const loose = hanging(before, move.color);

  if (loose.some((p) => p.square === move.from) && safe(after, move.to)) {
    return `Your ${NAMES[move.piece]} was hanging on ${move.from}. On ${move.to} it's safe.`;
  }
  const guarded = loose.find(
    (p) =>
      p.square !== move.from &&
      after.attackers(p.square, move.color).includes(move.to) &&
      after.moves({ verbose: true }).some((m) => m.to === p.square) &&
      safe(after, p.square, move.to),
  );
  if (guarded) return `Your ${NAMES[move.piece]} now guards the ${NAMES[guarded.type]} on ${guarded.square}, which was hanging.`;
  return null;
}
