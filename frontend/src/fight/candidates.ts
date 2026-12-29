import { Chess, type Move, type PieceSymbol } from "chess.js";
import { PIECE_WORDS, tokenize } from "../chess/moveParse";

/** When a phrase names a piece and a square that several of that piece can reach, those moves; otherwise none. */
export function ambiguousMoves(fen: string, input: string): Move[] {
  const san = /^([KQRBN])x?([a-h][1-8])$/i.exec(input.trim());
  const words = tokenize(input);
  const squares = san ? [san[2].toLowerCase()] : words.filter((w) => /^[a-h][1-8]$/.test(w));
  const pieces = new Set<PieceSymbol>(
    san ? [san[1].toLowerCase() as PieceSymbol] : words.filter((w) => Object.hasOwn(PIECE_WORDS, w)).map((w) => PIECE_WORDS[w]),
  );
  if (squares.length !== 1 || pieces.size !== 1) return [];
  const [piece] = pieces;
  const moves = new Chess(fen).moves({ verbose: true }).filter((m) => m.to === squares[0] && m.piece === piece && !m.promotion);
  return moves.length > 1 ? moves : [];
}
