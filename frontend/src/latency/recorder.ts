export interface FunctionTiming {
  id: string;
  name: string;
  /** Epoch ms when the agent requested the call. */
  at: number;
  /** Request-to-response time in ms; absent if the call never finished. */
  ms?: number;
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
}

export class LatencyRecorder {
  private session: VoiceSession;
  private open = new Map<string, FunctionTiming>();
  private turn: { start: number; functions: string[]; functionMs: number } | null = null;

  constructor(model: string, private now: () => number = Date.now, label?: string) {
    this.session = { model, startedAt: new Date(now()).toISOString(), reports: [], functionCalls: [], turns: [] };
    if (label) this.session.label = label;
  }

  record(event: { type: string; [k: string]: unknown }): void {
    if (event.type === "ConversationText" && event.role === "user") {
      // A new user turn restarts the wait; one without a spoken reply records nothing.
      this.turn = { start: this.now(), functions: [], functionMs: 0 };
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
    const f: FunctionTiming = { id, name, at: this.now() };
    this.open.set(id, f);
    this.session.functionCalls.push(f);
    this.turn?.functions.push(name);
  }

  functionEnd(id: string): void {
    const f = this.open.get(id);
    if (!f) return;
    this.open.delete(id);
    f.ms = this.now() - f.at;
    if (this.turn) this.turn.functionMs += f.ms;
  }

  /** Call for every agent audio chunk; the first one after a user turn closes that turn's wait. */
  audio(): void {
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
