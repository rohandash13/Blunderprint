// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createScene, type Scene } from "./scene";
import { spritePaths } from "./sprites";

const draw = vi.fn();
let hidden = false;
let scene: Scene | null = null;
const canvas = () =>
  ({
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: draw,
      clearRect() {},
      fillRect() {},
    }),
  }) as unknown as HTMLCanvasElement;
const open = () =>
  (scene = createScene({ scene: canvas(), effects: canvas(), calm: false, space: () => ({ left: 10, top: 10, width: 100, height: 80 }) }));

beforeEach(() => {
  vi.useFakeTimers();
  draw.mockClear();
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  Object.assign(window, { innerWidth: 120, innerHeight: 90 });
});
afterEach(() => {
  scene?.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("draws while visible and pauses while the tab is hidden", () => {
  open();
  vi.advanceTimersByTime(200);
  const drawn = draw.mock.calls.length;
  expect(drawn).toBeGreaterThan(2);
  hidden = true;
  vi.advanceTimersByTime(1000);
  expect(draw).toHaveBeenCalledTimes(drawn);
});
it("stops for good when destroyed, including delayed effects", () => {
  const s = open();
  s.strike({ x: 0, y: 0 });
  s.destroy();
  draw.mockClear();
  vi.advanceTimersByTime(2000);
  expect(draw).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it("does nothing, without failing, when canvas is unavailable", () => {
  const none = { getContext: () => null } as unknown as HTMLCanvasElement;
  const s = createScene({ scene: none, effects: none, calm: false, space: () => ({ left: 0, top: 0, width: 1, height: 1 }) });
  s.set({ dawn: 1 });
  s.strike({ x: 0, y: 0 });
  s.destroy();
});
it("draws every piece in both colors, and no two alike", () => {
  const all = (["p", "n", "b", "r", "q", "k"] as const).flatMap((p) => [spritePaths(p, true), spritePaths(p, false)]);
  expect(all.every((paths) => paths.length === 4)).toBe(true);
  expect(new Set(all.map((p) => JSON.stringify(p))).size).toBe(12);
});
