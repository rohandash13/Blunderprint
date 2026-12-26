// Replays docs/eval/voice-script.json against the dev app in headless Chrome and saves the latency session.
// Usage: node scripts/replay_voice.mjs --think open_ai:gpt-4o-mini --run gpt-4o-mini-1 [--app http://localhost:5173]
//        [--turns N] (first N turns only) [--out DIR] (default results/voice_sessions)
// Needs: the Vite dev server running (see docs/eval/voice-script.md) and Chrome installed. Node 22+ (global WebSocket).
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveTurn } from "./eval_moves.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
);
const think = args.think ?? "open_ai:gpt-4o-mini";
const run = args.run ?? think.replace(/[^a-z0-9.-]+/gi, "_");
const app = args.app ?? "http://localhost:5173";
const chrome = args.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const port = Number(args.port ?? 9333);
const QUIET_MS = 4000;
const TURN_MAX_MS = 45000;
const CALL_MAX_MS = 15000;
const RUN_MAX_MS = 30 * 60 * 1000; // 30 turns at the 45 s cap is ~23 min; anything longer is stuck
const deadline = setTimeout(() => {
  console.error(`run exceeded ${RUN_MAX_MS / 60000} min; giving up`);
  proc?.kill();
  process.exit(2);
}, RUN_MAX_MS);
const script = JSON.parse(readFileSync(join(root, "docs/eval/voice-script.json"), "utf8"));
if (args.turns) script.turns = script.turns.slice(0, Number(args.turns)); // smoke tests

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 1 s of 16-bit mono silence: the fake microphone, so speech-to-text never fires on noise. */
function silentWav(path) {
  const rate = 24000;
  const data = Buffer.alloc(rate * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(path, Buffer.concat([h, data]));
}

async function waitForJson(url, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, i === 0 ? {} : {});
      if (r.ok) return r.json();
    } catch {
      // Chrome is still starting
    }
    await sleep(200);
  }
  throw new Error(`no answer from ${url}`);
}

class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { ok, fail } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
      }
    };
  }
  /** Every call times out: a page that reloads or hangs mid-call never answers, and the run must fail, not wait. */
  send(method, params = {}, ms = CALL_MAX_MS) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        fail(new Error(`no answer to ${method} within ${ms} ms`));
      }, ms);
      this.pending.set(id, { ok: (v) => (clearTimeout(timer), ok(v)), fail: (e) => (clearTimeout(timer), fail(e)) });
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "page error");
    return r.result.value;
  }
  async until(expression, what, ms = 30000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await this.eval(expression)) return;
      await sleep(250);
    }
    throw new Error(`timed out waiting for ${what}`);
  }
  click(name) {
    return this.eval(`(() => {
      const b = [...document.querySelectorAll("button")].find(x => x.textContent.trim() === ${JSON.stringify(name)} && !x.disabled);
      if (!b) return false; b.click(); return true; })()`);
  }
}

const profile = mkdtempSync(join(tmpdir(), "bp-replay-"));
const wav = join(profile, "silence.wav");
silentWav(wav);
const proc = spawn(chrome, [
  "--headless=new",
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  "--use-fake-ui-for-media-stream",
  "--use-fake-device-for-media-stream",
  `--use-file-for-fake-audio-capture=${wav}`,
  "--autoplay-policy=no-user-gesture-required",
  "--mute-audio", // replies still stream and play (timing is unchanged); they just are not heard
  "--window-size=1440,1000",
  "about:blank",
], { stdio: "ignore" });

try {
  await waitForJson(`http://127.0.0.1:${port}/json/version`);
  const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`);
  const target = targets.find((t) => t.type === "page");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  const page = new Page(ws);
  await page.send("Runtime.enable");
  const url = `${app}/?think=${encodeURIComponent(think)}&label=${encodeURIComponent(run)}`;
  await page.send("Page.navigate", { url });
  await page.until(`document.readyState === "complete"`, "page load");

  await page.until(`!![...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Try ${script.player}")`, "landing");
  await page.click(`Try ${script.player}`);
  await page.until(`!![...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Drill this pattern")`, "profile", 90000);
  await page.click("Drill this pattern");
  await page.until(`!![...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Start voice")`, "drill");
  await page.click("Start voice");
  await page.until(`!!window.__bpRecorder`, "voice session", 30000);
  // Spoken turns always reach the coach, so typed turns go through its question box: the conversation drawer
  // outside drills, or the drill composer switched to "Ask coach a question".
  const BOX = `(document.querySelector("#coach-message") || document.querySelector("#move-input"))`;
  await page.until(`!!${BOX}`, "message box", 30000);

  const quiet = async () => {
    const end = Date.now() + TURN_MAX_MS;
    while (Date.now() < end) {
      const idle = await page.eval(`Date.now() - (window.__bpRecorder.lastActivity() || 0)`);
      if (idle >= QUIET_MS) return true;
      await sleep(250);
    }
    return false;
  };
  // The coach introduces itself on Start voice; wait for it to start and finish before the first turn.
  await page.until(`window.__bpRecorder.lastActivity() > 0`, "coach introduction", 30000);
  await quiet();

  const sentTurns = [];
  for (const [i, raw] of script.turns.entries()) {
    // Move placeholders ({played}, {best}, {alt}) become legal moves for the drill now on the board.
    const board = raw.includes("{") ? await page.eval(`window.__bpBoard ? window.__bpBoard() : null`) : null;
    if (raw.includes("{") && !board) throw new Error("the app exposes no window.__bpBoard (dev build with ?label= needed)");
    const { text } = resolveTurn(raw, board ?? { fen: "", drill: null });
    sentTurns.push(text);
    const sent = await page.eval(`(() => {
      const ask = [...document.querySelectorAll("button")].find(b => b.textContent.trim() === "Ask coach a question");
      const el = ${BOX};
      if (!el) return false;
      if (el.id === "move-input" && el.placeholder !== "Ask your coach a question" && ask) ask.click();
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
      setter.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      setTimeout(() => el.form.requestSubmit(), 0);
      return true; })()`);
    if (!sent) throw new Error(`conversation box missing at turn ${i + 1}`);
    await sleep(500);
    const ok = await quiet();
    console.log(`${String(i + 1).padStart(2)}/${script.turns.length} ${ok ? "ok     " : "timeout"} ${text}`);
  }

  const session = await page.eval(`window.__bpRecorder.export()`);
  session.script = script.version;
  session.sentTurns = sentTurns;
  session.app = app;
  const outDir = args.out ? resolve(args.out) : join(root, "results/voice_sessions");
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `${run}.json`);
  writeFileSync(out, JSON.stringify(session, null, 2));
  console.log(`saved ${out}: ${session.turns.length} timed turns, ${session.functionCalls.length} function calls`);
  ws.close();
} finally {
  clearTimeout(deadline);
  proc.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Chrome may still hold the profile on Windows; it is in the temp folder
  }
}
