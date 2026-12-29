/**
 * The swamp, the boss and the hit effects, drawn at low resolution on two canvases. The scene is the health bar:
 * `dawn` goes from 0 (gloom, thick fog) to 1 (sunrise) as the boss weakens. It knows nothing about chess.
 */
export interface Scene {
  set(next: { dawn?: number; talking?: boolean; defeated?: boolean; present?: boolean }): void;
  /** Sparks fly from the point to the boss, who recoils. Points are in CSS pixels. */
  strike(from: { x: number; y: number }): void;
  flinch(): void;
  lunge(at: DOMRect | null): void;
  destroy(): void;
}

export interface SceneOptions {
  scene: HTMLCanvasElement;
  effects: HTMLCanvasElement;
  /** Free space for the boss's crown and face, in CSS pixels; its body continues below, behind the dialogue. */
  space(): { left: number; top: number; width: number; height: number };
  /** Reduced motion: no shake, flashes or particles, and slow steps. */
  calm: boolean;
}

type Rgb = [number, number, number];
interface Particle { x: number; y: number; vx: number; vy: number; g: number; life: number; size: number; color: string }

const FRAME_MS = 66;
const CALM_FRAME_MS = 400;
/** Share of the boss's height taken by crown and face. */
const FACE = 0.46;

const rgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const palette = (...h: string[]) => h.map(rgb);

const GLOOM = palette("#3b3557", "#4a4268", "#5f5479", "#7a6a8b", "#97839b", "#b39ca6");
const DAWN = palette("#4a78a8", "#6f9dbf", "#a5c0c4", "#f1cfa0", "#ffb877", "#ff9a6b");
const BOSS = palette("#2a2340", "#40365e", "#5c5080", "#8175a3", "#aca2c4", "#dcd6e6");
const [SUN_TOP, SUN, FLASH, FOG, MOUTH, EYE_TOP, EYE] = palette("#fff3c4", "#ffe08a", "#fff8e6", "#cdc2d4", "#1a142b", "#fff0a8", "#ffae2e");
const HILLS = [
  { row: 0, height: 0.34, freq: 0.35, gloom: rgb("#6d5f86"), dawn: rgb("#7fa39a") },
  { row: 1, height: 0.2, freq: 0.7, gloom: rgb("#54486f"), dawn: rgb("#5b8577") },
  { row: 2, height: 0.09, freq: 1.3, gloom: rgb("#3f3558"), dawn: rgb("#3f6557") },
];
const TREE = palette("#2b2342", "#2d463f");
const WATER_NEAR = palette("#54496c", "#7fa7a5");
const WATER_FAR = palette("#2d2543", "#2f5a5e");
const GLINT = palette("#8d7c9d", "#ffd9a0");

/** Tileable value noise, seeded so the landscape is the same every time. */
const N = 128;
const NOISE = (() => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = new Float32Array(N * N);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  for (const [c, amp] of [[8, 0.5], [16, 0.28], [32, 0.14], [64, 0.08]]) {
    const grid = Array.from({ length: c * c }, rnd);
    const at = (a: number, b: number) => grid[(b % c) * c + (a % c)];
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const fx = (x / N) * c, fy = (y / N) * c;
        const x0 = fx | 0, y0 = fy | 0;
        const u = smooth(fx - x0), v = smooth(fy - y0);
        out[y * N + x] += amp * ((at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v);
      }
  }
  return out;
})();
const noise = (x: number, y: number) => NOISE[((y | 0) & 127) * N + ((x | 0) & 127)];
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const dither = (x: number, y: number) => BAYER[(y & 3) * 4 + (x & 3)];

/** Half-width of the king's silhouette at height v (0 crown, 1 base). */
function outline(v: number): number {
  if (v < 0.035) return 0.035;
  if (v < 0.075) return 0.11;
  if (v < 0.11) return 0.035;
  if (v < 0.21) return 0.33 - (0.09 * (v - 0.11)) / 0.1;
  if (v < 0.43) return 0.2 + 0.1 * Math.sqrt(Math.max(0, 1 - ((v - 0.32) / 0.13) ** 2));
  if (v < 0.48) return 0.37;
  return 0.27 + 0.5 * ((v - 0.48) / 0.52) ** 1.25;
}

export function createScene({ scene, effects, space, calm }: SceneOptions): Scene {
  const ctx = scene.getContext("2d");
  const fx = effects.getContext("2d");
  if (!ctx || !fx) return { set() {}, strike() {}, flinch() {}, lunge() {}, destroy() {} };

  let W = 0, H = 0, scale = 4, narrow = false;
  let image: ImageData;
  let backdrop = new Uint8ClampedArray(0);
  let backdropKey = -1;
  let particles: Particle[] = [];
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const s = { goal: 0, dawn: 0, talking: false, defeated: false, gone: 0, present: false, risen: 0, hit: 0, lunge: 0, t: 0 };
  let boss = { x: 0, y: 0 };
  /** Glides to the free space instead of jumping when the layout changes. */
  let area: { left: number; top: number; width: number; height: number } | null = null;

  function resize() {
    narrow = window.innerWidth <= 900;
    scale = narrow ? 3 : 4;
    W = Math.max(1, Math.ceil(window.innerWidth / scale));
    H = Math.max(1, Math.ceil(window.innerHeight / scale));
    for (const c of [scene, effects]) {
      c.width = W;
      c.height = H;
    }
    image = ctx!.createImageData(W, H);
    backdropKey = -1;
  }

  function drawBackdrop() {
    const key = Math.round(s.dawn * 40);
    if (key === backdropKey) return;
    backdropKey = key;
    const d = key / 40;
    backdrop = new Uint8ClampedArray(W * H * 4);
    const horizon = H * (narrow ? 0.42 : 0.68);
    const sky = GLOOM.map((c, i) => mix(c, DAWN[i], d));
    const hills = HILLS.map((h) => ({ ...h, color: mix(h.gloom, h.dawn, d) }));
    const tree = mix(TREE[0], TREE[1], d);
    const near = mix(WATER_NEAR[0], WATER_NEAR[1], d), far = mix(WATER_FAR[0], WATER_FAR[1], d), glint = mix(GLINT[0], GLINT[1], d);
    const sun = { x: W * (narrow ? 0.78 : 0.9), y: horizon - d * H * 0.3 + H * 0.1, r: H * 0.075 };
    const trees = [0.06, 0.52, 0.66, 0.97].map((q) => ({ x: (q * W) | 0, h: H * (0.2 + 0.12 * noise(((q * W) | 0) * 9, 3)) }));
    for (let x = 0; x < W; x++) {
      const crests = hills.map((h) => horizon - H * h.height * (0.35 + 0.9 * noise(x * h.freq * 0.45 + h.row * 37, h.row * 41 + 9)));
      for (let y = 0; y < H; y++) {
        let c: Rgb;
        if (y < horizon) {
          const v = (y / horizon) * (sky.length - 1);
          c = sky[Math.min(sky.length - 1, (v | 0) + (v - (v | 0) > dither(x, y) ? 1 : 0))];
          const dx = x - sun.x, dy = y - sun.y;
          if (d > 0.05 && dx * dx + dy * dy < sun.r * sun.r) c = dy < -sun.r * 0.2 ? SUN_TOP : SUN;
          hills.forEach((h, i) => {
            if (y > crests[i]) c = h.color;
          });
          const up = horizon - y;
          for (const t of trees) {
            if (up >= t.h) continue;
            const trunk = x - t.x - ((up * 0.08) | 0);
            if (Math.abs(trunk) < (up < t.h * 0.5 ? 2 : 1)) c = tree;
            for (const b of [0.45, 0.62, 0.8]) {
              const rise = up - t.h * b;
              if (rise >= 0 && rise < 9 && (trunk === Math.ceil(rise) || trunk === -Math.ceil(rise))) c = tree;
            }
          }
        } else {
          const v = (y - horizon) / (H - horizon);
          c = mix(near, far, Math.floor(v * 5 + dither(x, y) * 0.9) / 5);
          if (y & 1 && noise(x * 0.35, y * 3) > 0.6) c = mix(c, glint, 0.45);
        }
        const p = (y * W + x) * 4;
        backdrop[p] = c[0];
        backdrop[p + 1] = c[1];
        backdrop[p + 2] = c[2];
        backdrop[p + 3] = 255;
      }
    }
  }

  function put(x: number, y: number, c: Rgb, alpha = 1) {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const p = (y * W + x) * 4;
    const data = image.data;
    for (let i = 0; i < 3; i++) data[p + i] += (c[i] - data[p + i]) * alpha;
  }

  function drawBoss() {
    const { t, dawn } = s;
    const goal = space();
    const from = area ?? goal;
    const glide = calm ? 1 : 0.22;
    const ease = (k: "left" | "top" | "width" | "height") => from[k] + (goal[k] - from[k]) * glide;
    area = { left: ease("left"), top: ease("top"), width: ease("width"), height: ease("height") };
    const tall = Math.min(H * (narrow ? 0.4 : 0.8), area.height / scale / FACE);
    const height = Math.max(36, tall);
    const width = height * 0.62;
    const shaken = s.hit ? (s.hit % 2 ? 2 : -2) : 0;
    const top = area.top / scale + (calm ? 0 : Math.sin(t * 0.09) * 1.5) + shaken;
    const cx = (area.left + area.width / 2) / scale - (s.lunge ? Math.sin((s.lunge / 14) * Math.PI) * W * 0.09 : 0) + s.hit;
    boss = { x: cx, y: top + height * 0.34 };
    const flash = s.hit > 4 && !calm;
    for (let y = 0; y < height; y++) {
      const v = y / height;
      const half = outline(v) * width;
      const ragged = v < 0.45 ? 0.12 : 0.2 + 0.7 * (v - 0.45);
      for (let x = -Math.ceil(half * 1.5); x <= half * 1.5; x++) {
        const X = (cx + x) | 0, Y = (top + y) | 0;
        const n = noise(x * 1.1 + t * 0.5 + 60, y * 1.1 - t * 0.8);
        const edge = half * (1 + (n - 0.5) * 2 * ragged);
        if (Math.abs(x) > edge) continue;
        const q = dither(X, Y);
        if (v > 0.8 && (v - 0.8) / 0.2 > q) continue; // fades into the water
        if (s.gone > q * 0.9 + 0.05 * n || s.risen < q * 0.95) continue;
        if (dawn > 0.2 && v > 0.45 && n < dawn * 0.42) continue; // wears thin as it weakens
        let tone = 2.1 - (x / Math.max(1, half)) * 1.5 + (n - 0.5) * 4.2 - (v > 0.43 && v < 0.5 ? 1 : 0) + (v > 0.11 && v < 0.21 ? 1 : 0);
        if (Math.abs(x) > edge - 1.6) tone -= 1.4;
        put(X, Y, flash ? FLASH : BOSS[Math.max(0, Math.min(5, Math.floor(tone + q)))]);
      }
    }
    if (s.gone >= 0.5 || flash || s.risen < 0.7) return;
    const u = Math.max(0.8, height / 75);
    const eyeY = top + height * 0.31;
    const open = !calm && t % 70 < 3 ? 1 : Math.min(1, (s.risen - 0.7) / 0.25) * 4 * u;
    for (const side of [-1, 1])
      for (let i = 0; i < 7 * u; i++)
        for (let j = 0; j < open; j++) {
          if (j < (side < 0 ? i : 7 * u - i) * 0.32 && open > 1) continue; // slanted lids
          put(cx + side * height * 0.075 + i - 3.5 * u, eyeY + j, j < 1.4 * u ? EYE_TOP : EYE);
        }
    const jaw = s.talking && !calm ? 1 + Math.abs(Math.sin(t * 0.8)) * 4 * u : 1;
    for (let i = -9 * u; i < 9 * u; i++)
      for (let j = 0; j < jaw; j++) put(cx + i, top + height * 0.395 + j + (Math.abs(i | 0) % 4 < 2 ? 1 : 0), MOUTH);
  }

  function drawFog() {
    // Extra thick before the boss appears, thinner with every hit.
    const amount = (1 - s.dawn) * (1 - s.gone) * (1 + (1 - s.risen) * 0.9);
    if (amount <= 0.02) return;
    const start = H * (narrow ? 0.3 : 0.5) * (0.35 + 0.65 * s.risen);
    for (let y = start | 0; y < H; y++) {
      const lift = 0.24 * Math.sin(((y - start) / (H - start)) * 3.1) * amount;
      for (let x = 0; x < W; x++) {
        const n = noise(x * 0.42 + s.t * 0.35, y * 1.5 + 20) * 0.6 + noise(x * 0.8 - s.t * 0.22, y * 2.2 + 70) * 0.4;
        if ((n - 0.62 + lift) * 5 > dither(x, y)) put(x, y, FOG, 0.62);
      }
    }
  }

  function frame() {
    s.t++;
    s.dawn += (s.goal - s.dawn) * (calm ? 0.5 : 0.09);
    if (Math.abs(s.goal - s.dawn) < 0.004) s.dawn = s.goal;
    if (s.present) s.risen = calm ? 1 : Math.min(1, s.risen + 0.03);
    if (s.defeated) s.gone = calm ? 1 : Math.min(1, s.gone + 0.035);
    drawBackdrop();
    image.data.set(backdrop);
    drawBoss();
    drawFog();
    ctx!.putImageData(image, 0, 0);
    fx!.clearRect(0, 0, W, H);
    particles = particles.filter((p) => p.life-- > 0);
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.g;
      fx!.fillStyle = p.color;
      fx!.fillRect(p.x | 0, p.y | 0, p.size, p.size);
    }
    if (s.hit) s.hit--;
    if (s.lunge) s.lunge--;
  }

  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  };
  const rand = (max: number) => Math.random() * max;

  function burst(count: number, colors: string[]) {
    for (let i = 0; i < count; i++) {
      const angle = rand(6.28), speed = 1 + rand(5);
      particles.push({
        x: boss.x, y: boss.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, g: 0.16,
        life: (8 + rand(14)) | 0, size: (1 + rand(3)) | 0, color: colors[i % colors.length],
      });
    }
  }

  resize();
  frame();
  window.addEventListener("resize", resize);
  const loop = setInterval(() => {
    if (!document.hidden) frame();
  }, calm ? CALM_FRAME_MS : FRAME_MS);

  return {
    set(next) {
      if (next.dawn !== undefined) s.goal = next.dawn;
      if (next.talking !== undefined) s.talking = next.talking;
      if (next.present !== undefined && next.present !== s.present) {
        s.present = next.present;
        if (!next.present) s.risen = 0;
      }
      if (next.defeated !== undefined) {
        s.defeated = next.defeated;
        if (!next.defeated) s.gone = 0;
      }
    },
    strike(from) {
      if (calm) return;
      const a = { x: from.x / scale, y: from.y / scale };
      const steps = 7;
      for (let i = 0; i < 46; i++) {
        const lag = (i % 9) * 0.05 * 0.3;
        particles.push({
          x: a.x + (boss.x - a.x) * lag + rand(4) - 2, y: a.y + rand(4) - 2,
          vx: ((boss.x - a.x) / steps) * (1 - lag), vy: (boss.y - a.y) / steps, g: 0,
          life: steps + (i % 4), size: i % 3 ? 2 : 3, color: ["#fff0a8", "#ffb63d", "#ffffff"][i % 3],
        });
      }
      later(() => burst(90, ["#dcd6e6", "#aca2c4", "#8175a3", "#fff0a8"]), 420);
    },
    flinch() {
      if (!calm) s.hit = 9;
    },
    lunge(at) {
      if (calm) return;
      s.lunge = 14;
      if (!at) return;
      for (let i = 0; i < 150; i++)
        particles.push({
          x: at.right / scale + rand(20), y: (at.top + rand(at.height)) / scale,
          vx: (-at.width / scale / 9) * (0.6 + rand(0.7)), vy: rand(1) - 0.5, g: 0,
          life: (8 + rand(7)) | 0, size: (2 + rand(5)) | 0, color: ["#dcd6e6", "#aca2c4", "#8175a3"][i % 3],
        });
    },
    destroy() {
      clearInterval(loop);
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", resize);
    },
  };
}
