// Turns the eval script's move placeholders into legal moves for the live drill (script-v2).
//   {played}  the move the player actually made in the game: a realistic wrong attempt
//   {best}    the engine's best move
//   {alt}     a legal move on the current board that is neither of those, for what-ifs
// Moves are written the way a player would say them ("knight to f3", "bishop takes f7"), or as SAN when the
// spoken form would be ambiguous ("Nge2"), so every move turn reaches play_move/try_move as a legal move.
import { Chess } from "../frontend/node_modules/chess.js/dist/esm/chess.js";

const PIECE = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

function move(fen, uci) {
  const board = new Chess(fen);
  const legal = board.moves({ verbose: true });
  const m = legal.find((x) => x.from + x.to + (x.promotion ?? "") === uci);
  if (!m) throw new Error(`move ${uci} is not legal in ${fen}`);
  return { m, legal };
}

export function spoken(fen, uci) {
  const { m, legal } = move(fen, uci);
  if (m.san.startsWith("O-O-O")) return "castle queenside";
  if (m.san.startsWith("O-O")) return "castle kingside";
  if (m.promotion) return m.san.replace(/[+#]$/, "");
  const sameWords = legal.filter((x) => x.piece === m.piece && x.to === m.to && !!x.captured === !!m.captured);
  if (sameWords.length > 1) return m.san.replace(/[+#]$/, "");
  return `${PIECE[m.piece]} ${m.captured ? "takes" : "to"} ${m.to}`;
}

function alt(fen, exclude) {
  const legal = new Chess(fen).moves({ verbose: true });
  const pick = legal
    .map((x) => ({ uci: x.from + x.to + (x.promotion ?? ""), san: x.san }))
    .filter((x) => !exclude.includes(x.uci))
    .sort((a, b) => a.san.localeCompare(b.san))[0];
  if (!pick) throw new Error(`no alternative legal move in ${fen}`);
  return pick.uci;
}

/** board: { fen, drill: { fen, played, best } | null }, read from the page's dev hook. */
export function resolveTurn(text, board) {
  const slot = text.match(/\{(played|best|alt)\}/)?.[1];
  if (!slot) return { text };
  const d = board.drill;
  if (!d) throw new Error(`turn "${text}" needs a move but there is no drill on the board`);
  const uci = slot === "alt" ? alt(board.fen, [d.played, d.best]) : d[slot];
  const fen = slot === "alt" ? board.fen : d.fen;
  return { text: text.replace(`{${slot}}`, spoken(fen, uci)), uci };
}
