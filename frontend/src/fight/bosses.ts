/** A boss stands for one mistake pattern. Its lines mock the move or itself, never the player's ability. */
export interface Boss {
  tag: string;
  name: string;
  /** Singular; "Made of 107 quiet mistakes from your own games". */
  madeOf: string;
  /** Deepgram voice. */
  voice: string;
  lines: {
    entrance: string;
    hit: string[];
    scratch: string[];
    counter: string[];
    won: string;
    lost: string;
    ended: string;
  };
}

export const BOSSES: Record<string, Boss> = {
  positional: {
    tag: "positional",
    name: "The Fog",
    madeOf: "quiet mistake",
    voice: "aura-2-zeus-en",
    lines: {
      entrance: "I am The Fog. I live in the quiet moves, where nothing seems to be happening.",
      hit: ["You saw through me.", "Light. I hate light.", "That one went right through me.", "I'm wearing thin.", "How did you see that?"],
      scratch: ["A breeze. Nothing more.", "You barely stirred me.", "Close. I'm still here."],
      counter: ["You walked right into me.", "Lost in the fog again.", "That is how I grow."],
      won: "I can't hold on. The board is clear.",
      lost: "The fog closes in. Come back when you can see.",
      ended: "I'm thinner, but I'm still here.",
    },
  },
};

export function bossFor(tag: string): Boss | null {
  return Object.hasOwn(BOSSES, tag) ? BOSSES[tag] : null;
}
