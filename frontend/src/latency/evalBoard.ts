/** What scripts/replay_voice.mjs reads (labelled dev runs only) to turn {played}/{best}/{alt} into legal moves. */
export interface EvalBoard {
  fen: string;
  drill: { fen: string; played: string; best: string } | null;
}

export function evalBoard(
  visibleFen: string,
  drill: { example: { fen: string; played: string; best: string } } | null,
): EvalBoard {
  return {
    fen: visibleFen,
    drill: drill ? { fen: drill.example.fen, played: drill.example.played, best: drill.example.best } : null,
  };
}
