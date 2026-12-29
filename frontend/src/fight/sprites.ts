/** Hand-drawn 16×16 chess pieces. "X" is body, "o" a cut line; all but the knight are mirrored halves. */
export type SpritePiece = "p" | "n" | "b" | "r" | "q" | "k";
const SIZE = 16;

const HALVES: Record<Exclude<SpritePiece, "n">, string[]> = {
  p: ["", "", "", "", "......XX", ".....XXX", ".....XXX", ".....XXX", "......XX", ".....XXX", "......XX", "......XX", ".....XXX", "...XXXXX", "..XXXXXX"],
  r: ["", "", "..XX..XX", "..XX..XX", "..XXXXXX", "..XXXXXX", "...ooooo", "....XXXX", "....XXXX", "....XXXX", "....XXXX", "....XXXX", "...XXXXX", "..XXXXXX", "..XXXXXX"],
  b: ["", ".......X", "......XX", ".....XXX", "....XXXX", "....XXXX", "....XXXX", ".....XXX", "......XX", "....XXXX", "......XX", "......XX", ".....XXX", "...XXXXX", "..XXXXXX"],
  q: ["", ".......X", ".X..X..X", ".X..X.XX", ".XX.X.XX", ".XXXXXXX", "..XXXXXX", "...ooooo", "....XXXX", ".....XXX", ".....XXX", "....XXXX", "...XXXXX", "..XXXXXX", "..XXXXXX"],
  k: ["", ".......X", ".....XXX", ".......X", "..XXX..X", ".XXXXXXX", ".XXXXXXX", ".XXXXXXX", "..XXXXXX", "...ooooo", "....XXXX", "....XXXX", "...XXXXX", "..XXXXXX", "..XXXXXX"],
};
const KNIGHT = [
  "", ".......X.X......", "......XXXXX.....", "....XXXXXXXX....", "...XXXoXXXXXX...", "..XXXXXXXXXXX...", "..XXXXXXXXXXXX..", "..XoXX.XXXXXXX..",
  "...XX.XXXXXXXX..", "......XXXXXXX...", ".....XXXXXXXX...", "....XXXXXXXX....", "...XXXXXXXXXX...", "..XXXXXXXXXXXX..", "..XXXXXXXXXXXX..",
];

const INK = {
  white: { line: "#2a2138", light: "#ffffff", body: "#f4e8cc", shade: "#c6b08a" },
  black: { line: "#120d1f", light: "#8f7fc4", body: "#4b3d70", shade: "#30264c" },
};

function matrix(piece: SpritePiece): string[][] {
  return Array.from({ length: SIZE }, (_, y) => {
    if (piece === "n") return [...(KNIGHT[y] ?? "").padEnd(SIZE, ".")];
    const half = (HALVES[piece][y] ?? "").padEnd(SIZE / 2, ".");
    const row = [...half, ...[...half].reverse()];
    if (piece === "b" && (y === 3 || y === 4)) row[9] = "o"; // the bishop's slit
    if (piece === "b" && y === 5) row[8] = "o";
    return row;
  });
}

/** One SVG path per color, so a piece is four elements instead of 256. */
export function spritePaths(piece: SpritePiece, white: boolean): { color: string; d: string }[] {
  const m = matrix(piece);
  const ink = white ? INK.white : INK.black;
  const solid = (x: number, y: number) => (m[y]?.[x] ?? ".") !== ".";
  const paths = new Map<string, string>();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      let color: string;
      if (!solid(x, y)) {
        if (!(solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) continue;
        color = ink.line;
      } else if (m[y][x] === "o") color = ink.line;
      else if (!solid(x - 1, y) || (!solid(x, y - 1) && x < 9)) color = ink.light;
      else if (!solid(x + 1, y) || !solid(x + 2, y) || y === 14) color = ink.shade;
      else color = ink.body;
      paths.set(color, `${paths.get(color) ?? ""}M${x} ${y}h1v1h-1z`);
    }
  return [...paths].map(([color, d]) => ({ color, d }));
}
