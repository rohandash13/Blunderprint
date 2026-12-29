export interface FunctionTiming {
  id: string;
  name: string;
  /** Epoch ms when the agent requested the call. */
  at: number;
  /** Request-to-response time in ms; absent if the call never finished. */
  ms?: number;
  /** How the call ended: refused means the pacing guard blocked it (waitingForPlayer). */
  outcome?: "ok" | "refused" | "illegal" | "error";
}

function outcomeOf(result: unknown): FunctionTiming["outcome"] {
  if (!result || typeof result !== "object") return "ok";
  if ("waitingForPlayer" in result) return "refused";
  if ((result as { verdict?: unknown }).verdict === "illegal") return "illegal";
  if ("error" in result) return "error";
  return "ok";
}

/** One user turn: the wait the player hears, from their final transcript to the first reply audio. */
export interface TurnTiming {
  waitMs: number;
  /** Time spent inside client functions during the wait. */
  functionMs: number;
  functions: string[];
}

export interface VoiceSession {
  model: string;
  label?: string;
  startedAt: string;
  /** Deepgram LatencyReport rows, in seconds. */
  reports: Record<string, number>[];
  functionCalls: FunctionTiming[];
  turns: TurnTiming[];
  /** Engine requests: round trip seen by the browser, server-side engine time, and cache hits. */
  engineCalls?: { roundTripMs: number; serverMs: number | null; cached: boolean }[];
  /** Ordered conversation and function calls, for the correctness gate (scripts/check_voice_sessions.py). */
  timeline: { t: number; kind: "user" | "assistant" | "function"; text: string }[];
  /** Agent lifecycle events, the app's own sends (respond, inject) and audio-burst starts, for the second-pass probe. */
  events?: AgentEventTiming[];
}

export interface AgentEventTiming {
  t: number;
  type: string;
  detail?: string;
}

/** Agent events worth timing; the rest (History, Welcome, ...) carry no timing signal. */
const TIMED = new Set([
  "UserStartedSpeaking",
  "FunctionCallRequest",
  "AgentThinking",
  "AgentStartedSpeaking",
  "AgentAudioDone",
  "InjectionRefused",
]);
/** Audio chunks closer together than this belong to one spoken burst. */
const BURST_GAP_MS = 300;

export class LatencyRecorder {
  private session: VoiceSession;
  private open = new Map<string, FunctionTiming>();
  private turn: { start: number; functions: string[]; functionMs: number } | null = null;
  private last = 0;
  private lastAudio = -Infinity;

  constructor(model: string, private now: () => number = Date.now, label?: string) {
    this.session = { model, startedAt: new Date(now()).toISOString(), reports: [], functionCalls: [], turns: [], timeline: [] };
    if (label) this.session.label = label;
  }

  /** Epoch ms of the last event, function call or audio chunk; replay harnesses wait for it to go quiet. */
  lastActivity(): number {
    return this.last;
  }

  record(event: { type: string; [k: string]: unknown }): void {
    this.last = this.now();
    if (TIMED.has(event.type)) this.event(event.type);
    if (event.type === "ConversationText") {
      const user = event.role === "user";
      this.session.timeline.push({ t: this.now(), kind: user ? "user" : "assistant", text: String(event.content ?? "") });
      // A new user turn restarts the wait; one without a spoken reply records nothing.
      if (user) this.turn = { start: this.now(), functions: [], functionMs: 0 };
      return;
    }
    if (event.type !== "LatencyReport") return;
    const row: Record<string, number> = {};
    for (const [k, v] of Object.entries(event)) {
      if (!k.endsWith("_latency")) continue;
      const n = typeof v === "number" ? v : parseFloat(String(v));
      if (Number.isFinite(n)) row[k] = n;
    }
    this.session.reports.push(row);
  }

  functionStart(id: string, name: string): void {
    this.last = this.now();
    const f: FunctionTiming = { id, name, at: this.now() };
    this.open.set(id, f);
    this.session.functionCalls.push(f);
    this.session.timeline.push({ t: f.at, kind: "function", text: name });
    this.turn?.functions.push(name);
  }

  functionEnd(id: string, result?: unknown): void {
    const f = this.open.get(id);
    if (!f) return;
    this.open.delete(id);
    f.ms = this.now() - f.at;
    if (arguments.length > 1) f.outcome = outcomeOf(result);
    if (this.turn) this.turn.functionMs += f.ms;
  }

  /** The app's own sends: "respond" (FunctionCallResponse, detail = function name) and "inject" (InjectAgentMessage). */
  mark(type: string, detail?: string): void {
    this.event(type, detail);
  }

  private event(type: string, detail?: string): void {
    const e: AgentEventTiming = { t: this.now(), type };
    if (detail !== undefined) e.detail = detail;
    (this.session.events ??= []).push(e);
  }

  /** Call for every agent audio chunk; the first one after a user turn closes that turn's wait. */
  audio(): void {
    this.last = this.now();
    if (this.now() - this.lastAudio >= BURST_GAP_MS) this.event("audio");
    this.lastAudio = this.now();
    if (!this.turn) return;
    const { start, functions, functionMs } = this.turn;
    this.session.turns.push({ waitMs: this.now() - start, functionMs, functions });
    this.turn = null;
  }

  engine(roundTripMs: number, serverMs: number | null, cached: boolean): void {
    (this.session.engineCalls ??= []).push({ roundTripMs, serverMs, cached });
  }

  export(): VoiceSession {
    return structuredClone(this.session);
  }
}
