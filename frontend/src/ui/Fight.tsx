import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard } from "react-chessboard";
import type { CustomPieces } from "react-chessboard/dist/chessboard/types";
import type { Boss } from "../fight/bosses";
import { LIVES } from "../fight/fight";
import type { Line } from "../fight/lines";
import { createScene, type Scene } from "../fight/scene";
import { FightSound } from "../fight/sound";
import { spritePaths, type SpritePiece } from "../fight/sprites";
import { useFight, type Analyze, type Cue, type Ghost } from "../fight/useFight";
import type { Example } from "../types";
import "./fight.css";
import { useReducedMotion } from "./useReducedMotion";

interface Props {
  boss: Boss;
  examples: Example[];
  /** How many of the player's mistakes the boss stands for. */
  count: number;
  analyze: Analyze;
  onLeave(): void;
  /** Tests replace the pauses between beats. */
  wait?: (ms: number) => Promise<void>;
}

function Sprite({ piece, white, size }: { piece: SpritePiece; white: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size ?? "100%"} height={size ?? "100%"} shapeRendering="crispEdges" aria-hidden="true">
      {spritePaths(piece, white).map((p) => (
        <path key={p.color} d={p.d} fill={p.color} />
      ))}
    </svg>
  );
}

const PIECES = (["w", "b"] as const).flatMap((c) => (["P", "N", "B", "R", "Q", "K"] as const).map((p) => `${c}${p}` as const));

function Heart({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 7 7" width="28" height="28" shapeRendering="crispEdges" aria-hidden="true">
      <path fill={on ? "#e2475b" : "#4a3f5e"} d="M1 1h2v1h1v-1h2v1h1v2h-1v1h-1v1h-1v1h-1v-1h-1v-1h-1v-1h-1v-2h1z" />
      {on && <path fill="#ffb0ae" d="M1 2h1v1h-1z" />}
    </svg>
  );
}

const SHAKE = ["0, 0", "-8px, 4px", "8px, -4px", "-4px, -4px", "4px, 4px", "0, 0"].map((d) => ({ transform: `translate(${d})` }));

/** A browser-remembered on/off choice; works for the session when storage is blocked. */
function useRemembered(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === "on";
    } catch {
      return false;
    }
  });
  const set = (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(key, next ? "on" : "off");
    } catch {
      // private mode
    }
  };
  return [on, set];
}

/** Squares are a multiple of 16 px where there is room, so every sprite pixel is the same size. */
function boardSize(): number {
  const { innerWidth: w, innerHeight: h } = window;
  if (w <= 900) return Math.floor(Math.min(w - 24, 560) / 8) * 8;
  const scale = Math.min(6, Math.floor((h - 184) / 128), Math.floor((w - 520) / 128));
  return Math.max(2, scale) * 128;
}

/** Reveals the lines like an old game's dialogue; screen readers get the whole text at once elsewhere. */
function useTypewriter(lines: Line[], instant: boolean, onLetter: () => void) {
  const total = lines.reduce((n, l) => n + l.text.length, 0);
  const [typed, setTyped] = useState(0);
  const letter = useRef(onLetter);
  letter.current = onLetter;
  useEffect(() => {
    if (instant) return setTyped(total);
    setTyped(0);
    let n = 0;
    const id = setInterval(() => {
      n = Math.min(total, n + 2);
      setTyped(n);
      if (n % 6 === 0) letter.current();
      if (n >= total) clearInterval(id);
    }, 28);
    return () => clearInterval(id);
  }, [lines, instant, total]);
  let left = typed;
  const shown = lines.map((l) => {
    const text = l.text.slice(0, Math.max(0, left));
    left -= l.text.length;
    return { who: l.who, text, rest: l.text.slice(text.length), active: text.length > 0 && text.length < l.text.length };
  });
  return { shown, bossTalking: shown.some((l) => l.active && l.who === "boss") };
}

export function Fight({ boss, examples, count, analyze, onLeave, wait }: Props) {
  const calm = useReducedMotion();
  const [classic, setClassic] = useRemembered("fight.classic");
  const [soundOn, setSoundOn] = useRemembered("fight.sound");
  const sound = useRef<FightSound | null>(null);
  sound.current ??= new FightSound(soundOn);
  const scene = useRef<Scene | null>(null);
  const sceneCanvas = useRef<HTMLCanvasElement>(null);
  const effectsCanvas = useRef<HTMLCanvasElement>(null);
  const space = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const calmRef = useRef(calm);
  calmRef.current = calm;

  const onCue = useCallback((cue: Cue) => {
    const s = sound.current!;
    switch (cue.type) {
      case "strike": {
        const r = boardRef.current?.querySelector(`[data-square="${cue.square}"]`)?.getBoundingClientRect();
        if (r) scene.current?.strike({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        return;
      }
      case "hit":
      case "won":
        scene.current?.flinch();
        s.hit();
        if (cue.type === "won") s.win();
        return;
      case "counter":
        scene.current?.lunge(boardRef.current?.getBoundingClientRect() ?? null);
        if (!calmRef.current) boardRef.current?.animate?.(SHAKE, { duration: 350, easing: "steps(7)" });
        return s.counter();
      case "scratch":
        scene.current?.lunge(null);
        return s.scratch();
      default:
        return s[cue.type]();
    }
  }, []);

  const { state, view, example, side, hintsLeft, actions } = useFight({ boss, examples, analyze, onCue, wait });
  const { phase, rounds, round, health, lives } = state;
  const { shown: typed, bossTalking } = useTypewriter(view.lines, calm, () => sound.current?.talk());

  useLayoutEffect(() => {
    if (!sceneCanvas.current || !effectsCanvas.current) return;
    const s = createScene({
      scene: sceneCanvas.current,
      effects: effectsCanvas.current,
      calm,
      space: () => space.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 200, height: 100 },
    });
    scene.current = s;
    return () => s.destroy();
  }, [calm]);
  useEffect(() => () => sound.current?.close(), []);
  useEffect(() => {
    scene.current?.set({ dawn: 1 - health / rounds, talking: bossTalking, defeated: phase === "won", present: true });
  }, [health, rounds, bossTalking, phase, calm]);

  const [size, setSize] = useState(boardSize);
  useEffect(() => {
    const fit = () => setSize(boardSize());
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  // ---------- board input ----------
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<{ from: Square; to: Square } | null>(null);
  const [text, setText] = useState("");
  useEffect(() => {
    setSelected(null);
    setPromotion(null);
  }, [view.fen, phase]);
  const canMove = phase === "aiming" || phase === "replay";
  const legal = useMemo(() => (canMove ? new Chess(view.fen).moves({ verbose: true }) : []), [view.fen, canMove]);
  const from = (square: string | null) => legal.filter((m) => m.from === square);

  const click = (square: Square) => {
    const moves = from(selected).filter((m) => m.to === square);
    if (moves.some((m) => m.promotion)) setPromotion({ from: selected!, to: square });
    else if (moves.length) actions.attack(moves[0].from + moves[0].to);
    else setSelected(square !== selected && from(square).length ? square : null);
  };
  const drop = (source: string, target: string, promote?: string): boolean => {
    const move = legal.find((m) => m.from === source && m.to === target && (!m.promotion || m.promotion === (promote ?? "q")));
    return !!move && actions.attack(move.from + move.to + (move.promotion ?? ""));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || phase === "resolving") return;
    actions.submit(text);
    setText("");
  };

  const squares: Record<string, CSSProperties> = {};
  const paint = (square: string, color: string) => (squares[square] = { backgroundColor: color });
  if (view.shown) {
    const boss = view.shown.by === "boss";
    paint(view.shown.uci.slice(0, 2), boss ? "#f0b3a4" : "#f7c95c");
    paint(view.shown.uci.slice(2, 4), boss ? "#ee8a83" : "#ffd978");
  }
  for (const g of view.ghosts) paint(g.uci.slice(2, 4), "#ee8a83");
  if (selected) {
    paint(selected, "#ffd978");
    for (const m of from(selected))
      squares[m.to] = {
        backgroundImage: m.captured
          ? "linear-gradient(#231c33,#231c33),linear-gradient(#231c33,#231c33),linear-gradient(#231c33,#231c33),linear-gradient(#231c33,#231c33)"
          : "linear-gradient(rgba(35,28,51,.6),rgba(35,28,51,.6))",
        backgroundSize: m.captured ? "100% 8%,100% 8%,8% 100%,8% 100%" : "25% 25%",
        backgroundPosition: m.captured ? "top,bottom,left,right" : "center",
        backgroundRepeat: "no-repeat",
      };
  }

  const ghosted = view.ghosts.map((g) => g.uci.slice(0, 2)).join();
  const pieces = useMemo<CustomPieces | undefined>(() => {
    if (classic) return undefined;
    const away = ghosted.split(",");
    return Object.fromEntries(
      PIECES.map((id) => [
        id,
        ({ squareWidth, square }: { squareWidth: number; square?: string }) => (
          <div style={{ width: squareWidth, height: squareWidth, opacity: square && away.includes(square) ? 0.35 : 1 }}>
            <Sprite piece={id[1].toLowerCase() as SpritePiece} white={id[0] === "w"} />
          </div>
        ),
      ]),
    );
  }, [classic, ghosted]);

  // ---------- focus: Enter always does the obvious next thing ----------
  const input = useRef<HTMLInputElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const told = view.lines.length > 0;
  useEffect(() => {
    if (!told || phase === "resolving" || phase === "replay") return;
    // On touch screens, focusing the field would cover the board with a keyboard.
    if (phase === "aiming") {
      if (!window.matchMedia?.("(pointer: coarse)").matches) input.current?.focus({ preventScroll: true });
    } else primary.current?.focus({ preventScroll: true });
  }, [phase, told]);

  const last = round + 1 === rounds;
  const buttons: { label: string; act(): void; go?: boolean }[] = (() => {
    if (!told && phase !== "replay") return []; // the result is still landing
    switch (phase) {
      case "intro":
        return [{ label: `Face ${boss.name}`, act: actions.advance, go: true }];
      case "replay":
        return [{ label: "Skip", act: actions.advance }];
      case "aiming":
        return [
          ...view.choices.map((c) => ({ label: c.label, act: () => void actions.attack(c.uci) })),
          ...(hintsLeft === 0 ? [{ label: "Show me the move", act: actions.reveal }] : []),
        ];
      case "hit":
      case "revealed":
        return [{ label: last ? "Finish" : "Next round", act: actions.advance, go: true }];
      case "countered":
        return [{ label: lives ? "Take it back" : "Continue", act: actions.advance, go: true }];
      case "scratch":
      case "unknown":
        return [{ label: "Take it back", act: actions.advance, go: true }];
      case "lost":
        return [
          { label: "Try again", act: actions.restart, go: true },
          ...(view.shown?.uci === example.best ? [] : [{ label: "Show me the move", act: actions.reveal }]),
        ];
      case "won":
      case "ended":
        return [
          { label: "Back to profile", act: onLeave, go: true },
          { label: "Fight again", act: actions.restart },
        ];
      default:
        return [];
    }
  })();

  const status =
    phase === "hit" ? ` Boss health ${health} of ${rounds}.` : phase === "countered" ? ` ${lives} ${lives === 1 ? "life" : "lives"} left.` : "";
  const intro = phase === "intro";
  const you = side === "w" ? "White" : "Black";
  const moveNo = example.fen.split(" ")[5];

  return (
    <div className={`fight${intro ? " is-intro" : ""}`} data-phase={phase}>
      <canvas ref={sceneCanvas} className="fight-scene" aria-hidden="true" />
      <canvas ref={effectsCanvas} className="fight-effects" aria-hidden="true" />

      <main className="fight-game">
        {!intro && (
          <section className="fight-left" aria-label="Your board" style={{ width: size + 8 }}>
            <div className="fight-board fight-frame" ref={boardRef}>
              <Chessboard
                id="fight"
                position={view.fen}
                boardWidth={size}
                boardOrientation={side === "w" ? "white" : "black"}
                arePiecesDraggable={canMove}
                isDraggablePiece={({ piece }) => piece[0] === side}
                onPieceDragBegin={(_p, square) => setSelected(square)}
                onPieceDragEnd={() => setSelected(null)}
                onPieceDrop={(a, b, piece) => drop(a, b, piece[1]?.toLowerCase())}
                onSquareClick={click}
                showPromotionDialog={promotion ? true : undefined}
                promotionToSquare={promotion?.to}
                onPromotionPieceSelect={(piece, a, b) => {
                  const source = promotion?.from ?? a;
                  const target = promotion?.to ?? b;
                  setPromotion(null);
                  return !!piece && !!source && !!target && drop(source, target, piece[1].toLowerCase());
                }}
                animationDuration={calm ? 0 : 220}
                customPieces={pieces}
                customSquareStyles={squares}
                customLightSquareStyle={{ backgroundColor: "#efe2c4" }}
                customDarkSquareStyle={{ backgroundColor: "#6d9276" }}
                customNotationStyle={{ color: "#231c33", fontFamily: "inherit", fontSize: "17px" }}
              />
              {view.ghosts.map((g, i) => (
                <GhostPiece key={g.uci + i} ghost={g} size={size} flipped={side === "b"} />
              ))}
            </div>
            <div className="fight-hud">
              <div className="fight-hearts" role="img" aria-label={`${lives} of ${LIVES} lives`}>
                {Array.from({ length: LIVES }, (_, i) => (
                  <Heart key={i} on={i < lives} />
                ))}
              </div>
              <p className="fight-turn">
                Round {round + 1} of {rounds}. You are {you}, move {moveNo}.
              </p>
            </div>
            <form className="fight-form" onSubmit={submit}>
              <label className="fight-sr" htmlFor="fight-move">
                Your move
              </label>
              <input
                id="fight-move"
                ref={input}
                type="text"
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="Type a move: rook f6"
              />
              <button className="fight-btn is-go" disabled={phase === "resolving"}>
                Attack
              </button>
              <button type="button" className="fight-btn" onClick={actions.hint} disabled={hintsLeft === 0 || phase === "resolving"}>
                Hint ({hintsLeft})
              </button>
            </form>
          </section>
        )}

        <section className="fight-right" aria-label="Boss">
          <div className="fight-options">
            <button type="button" aria-pressed={soundOn} onClick={() => (setSoundOn(!soundOn), sound.current!.set(!soundOn))}>
              Sound
            </button>
            <button type="button" aria-pressed={classic} onClick={() => setClassic(!classic)}>
              Classic pieces
            </button>
            {!intro && (
              <button type="button" onClick={actions.restart}>
                Restart
              </button>
            )}
            <button type="button" onClick={onLeave}>
              Leave
            </button>
          </div>
          <h1>{boss.name}</h1>
          <p className="fight-sub">
            {phase === "won" ? "Cleared. The sun is up." : `Made of ${count} ${boss.madeOf}${count === 1 ? "" : "s"} from your own games`}
          </p>
          {!intro && (
            <div className="fight-health fight-frame" role="img" aria-label={`Boss health ${health} of ${rounds}`}>
              {Array.from({ length: rounds }, (_, i) => (
                <i key={i} className={i < health ? "" : "is-off"} />
              ))}
            </div>
          )}
          <div className="fight-space" ref={space} />
          {view.heard && <p className="fight-heard fight-frame">“{view.heard}”</p>}
          <div className="fight-talk">
            <div aria-hidden="true" className="fight-lines">
              {typed.map((l, i) => (
                <p key={i} className={`is-${l.who}`}>
                  <b>{l.who === "boss" ? boss.name : "Coach"}</b>
                  <span>{l.text}</span>
                  <span className="is-rest">{l.rest}</span>
                </p>
              ))}
            </div>
            <div className="fight-sr" role="status">
              {view.lines.map((l) => `${l.who === "boss" ? boss.name : "Coach"}: ${l.text}`).join(" ") + (view.lines.length ? status : "")}
            </div>
            <div className="fight-actions">
              {buttons.map((b) => (
                <button key={b.label} type="button" ref={b.go ? primary : undefined} className={`fight-btn${b.go ? " is-go" : ""}`} onClick={() => (sound.current!.wake(), b.act())}>
                  {b.label}
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function GhostPiece({ ghost, size, flipped }: { ghost: Ghost; size: number; flipped: boolean }) {
  const piece = new Chess(ghost.fen).get(ghost.uci.slice(0, 2) as Square);
  if (!piece) return null;
  const at = (sq: string) => {
    const file = sq.charCodeAt(0) - 97;
    const rank = Number(sq[1]) - 1;
    return `translate(${(flipped ? 7 - file : file) * 100}%, ${(flipped ? rank : 7 - rank) * 100}%)`;
  };
  const style = { width: size / 8, height: size / 8, "--from": at(ghost.uci.slice(0, 2)), "--to": at(ghost.uci.slice(2, 4)) } as CSSProperties;
  return (
    <div className="fight-ghost" data-ghost={ghost.uci} style={style}>
      <Sprite piece={piece.type} white={piece.color === "w"} />
    </div>
  );
}
