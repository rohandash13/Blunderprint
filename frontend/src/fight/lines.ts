import { describeMove } from "../chess/facts";
import { sameMove } from "../chess/verdict";
import type { Boss } from "./bosses";
import type { Outcome } from "./judge";
import { reasonFor } from "./reasons";

export interface Line {
  who: "boss" | "coach";
  text: string;
}

export interface PlayedMove {
  /** The round's position, before the move. */
  fen: string;
  uci: string;
  outcome: Outcome;
  /** The opponent's best answer to the move. */
  reply: string | null;
  /** The mistake recorded in the player's game. */
  played: string;
  engineBest: string | null;
  round: number;
}

const pick = (pool: string[], round: number) => pool[round % pool.length];

/** "Queen to g8, check." Null when the move isn't legal there, so a line can never name an impossible move. */
function said(fen: string, uci: string | null): string | null {
  const spoken = uci && describeMove(fen, uci)?.spoken;
  return spoken ? `${spoken[0].toUpperCase()}${spoken.slice(1)}.` : null;
}

function replyTo(fen: string, uci: string, reply: string | null): string | null {
  const after = describeMove(fen, uci)?.fenAfter;
  return after ? said(after, reply) : null;
}

const join = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(" ");

export function entranceLine(boss: Boss, rounds: number): Line {
  const count = rounds === 1 ? "one of your own moves" : `${rounds} of your own moves`;
  return { who: "boss", text: `${boss.lines.entrance} I'm made of ${count}.` };
}

/** Shows why the old move failed; never the better one. */
export function replayLine(_boss: Boss, fen: string, played: string, reply: string | null, round: number): Line {
  const first = round === 0;
  return {
    who: "boss",
    text: join(
      said(fen, played),
      first ? "You played this in your real game." : "Another one of yours.",
      replyTo(fen, played, reply),
      first && "Let's see if you've learned.",
    ),
  };
}

export function outcomeLines(boss: Boss, m: PlayedMove): Line[] {
  switch (m.outcome) {
    case "hit": {
      const first = m.engineBest !== null && sameMove(m.uci, m.engineBest);
      const reason = reasonFor(m.fen, m.uci) ?? (first ? "That's the engine's first choice." : "That keeps your position together.");
      return [
        { who: "boss", text: pick(boss.lines.hit, m.round) },
        { who: "coach", text: join(said(m.fen, m.uci), reason) },
      ];
    }
    case "scratch":
      return [
        { who: "boss", text: pick(boss.lines.scratch, m.round) },
        { who: "coach", text: "Not bad, but there's a stronger move. Take it back and look again." },
      ];
    case "counter":
      return [
        {
          who: "boss",
          text: join(
            replyTo(m.fen, m.uci, m.reply),
            sameMove(m.uci, m.played) ? "You played this in the real game, too." : pick(boss.lines.counter, m.round),
          ),
        },
      ];
    case "unknown":
      return [{ who: "coach", text: "I can't check that one right now. Try it again, or play another move." }];
  }
}

export function endLine(boss: Boss, end: "won" | "lost" | "ended", health: number): Line {
  const left = end === "ended" && `You have ${health} position${health === 1 ? "" : "s"} left to solve.`;
  return { who: "boss", text: join(boss.lines[end], left) };
}
