import { describe, expect, it } from "vitest";
import { LatencyRecorder } from "./recorder";

function clock(start = 1000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe("LatencyRecorder", () => {
  it("keeps only LatencyReport events and parses every *_latency field as seconds", () => {
    const r = new LatencyRecorder("gpt-4o-mini");
    r.record({ type: "ConversationText", role: "user", content: "hi" });
    r.record({ type: "LatencyReport", stt_latency: "0.21", total_latency: "0.93", tts_latency: "0.18", note: "x" });
    r.record({ type: "LatencyReport", total_latency: "not-a-number" });
    r.functionStart("f1", "get_report");
    const s = r.export();
    expect(s.model).toBe("gpt-4o-mini");
    expect(s.reports).toEqual([{ stt_latency: 0.21, total_latency: 0.93, tts_latency: 0.18 }, {}]);
    expect(s.functionCalls.map((f) => f.name)).toEqual(["get_report"]);
    expect(typeof s.startedAt).toBe("string");
  });

  it("times each client function call from request to response", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.functionStart("a", "play_move");
    c.advance(40);
    r.functionStart("b", "get_hint");
    c.advance(260);
    r.functionEnd("a");
    c.advance(10);
    r.functionEnd("b");
    r.functionEnd("unknown");
    expect(r.export().functionCalls).toEqual([
      { id: "a", name: "play_move", at: 1000, ms: 300 },
      { id: "b", name: "get_hint", at: 1040, ms: 270 },
    ]);
  });

  it("measures the wait the player hears: final user transcript to the first audio chunk", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.audio(); // greeting audio before any user turn is not a wait
    r.record({ type: "ConversationText", role: "user", content: "what are my habits" });
    c.advance(900);
    r.functionStart("f", "get_report");
    c.advance(150);
    r.functionEnd("f");
    c.advance(350);
    r.audio();
    c.advance(20);
    r.audio(); // later chunks of the same reply are ignored
    r.record({ type: "ConversationText", role: "assistant", content: "You often..." });
    r.record({ type: "ConversationText", role: "user", content: "ok" });
    c.advance(700);
    r.audio();
    const turns = r.export().turns;
    expect(turns).toEqual([
      { waitMs: 1400, functionMs: 150, functions: ["get_report"] },
      { waitMs: 700, functionMs: 0, functions: [] },
    ]);
  });

  it("a user turn with no spoken reply records no wait", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.record({ type: "ConversationText", role: "user", content: "e4" });
    c.advance(100);
    r.record({ type: "ConversationText", role: "user", content: "d4" });
    c.advance(500);
    r.audio();
    expect(r.export().turns).toEqual([{ waitMs: 500, functionMs: 0, functions: [] }]);
  });

  it("records a session label so runs can be matched to the eval script", () => {
    const r = new LatencyRecorder("anthropic:claude-haiku", Date.now, "script-v1");
    expect(r.export().label).toBe("script-v1");
  });

  it("keeps engine round trips with the server's engine time and cache status", () => {
    const r = new LatencyRecorder("m");
    r.engine(420, 310, false);
    r.engine(90, null, true);
    expect(r.export().engineCalls).toEqual([
      { roundTripMs: 420, serverMs: 310, cached: false },
      { roundTripMs: 90, serverMs: null, cached: true },
    ]);
  });

  it("keeps an ordered timeline of user lines, coach lines and function calls for the correctness gate", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.record({ type: "ConversationText", role: "user", content: "knight to f3" });
    c.advance(5);
    r.functionStart("a", "play_move");
    r.record({ type: "ConversationText", role: "assistant", content: "Good move." });
    expect(r.export().timeline).toEqual([
      { t: 1000, kind: "user", text: "knight to f3" },
      { t: 1005, kind: "function", text: "play_move" },
      { t: 1005, kind: "assistant", text: "Good move." },
    ]);
  });

  it("tracks the last activity so a replay harness can wait for quiet", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    expect(r.lastActivity()).toBe(0);
    c.advance(10);
    r.record({ type: "AgentThinking" });
    c.advance(10);
    r.audio();
    expect(r.lastActivity()).toBe(1020);
  });

  it("keeps agent lifecycle events and the app's own sends, for the second-pass probe", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.record({ type: "UserStartedSpeaking" });
    r.record({ type: "ConversationText", role: "user", content: "go back" });
    c.advance(600);
    r.record({ type: "FunctionCallRequest", functions: [{ id: "a", name: "step_line" }] });
    c.advance(5);
    r.mark("respond", "step_line");
    r.mark("inject");
    c.advance(550);
    r.record({ type: "AgentThinking", content: "" });
    r.record({ type: "AgentStartedSpeaking" });
    c.advance(40);
    r.audio();
    c.advance(20);
    r.audio(); // same burst: not a new start
    r.record({ type: "InjectionRefused", message: "busy" });
    r.record({ type: "AgentAudioDone" });
    r.record({ type: "History", content: "ignored" });
    expect(r.export().events).toEqual([
      { t: 1000, type: "UserStartedSpeaking" },
      { t: 1600, type: "FunctionCallRequest" },
      { t: 1605, type: "respond", detail: "step_line" },
      { t: 1605, type: "inject" },
      { t: 2155, type: "AgentThinking" },
      { t: 2155, type: "AgentStartedSpeaking" },
      { t: 2195, type: "audio" },
      { t: 2215, type: "InjectionRefused" },
      { t: 2215, type: "AgentAudioDone" },
    ]);
  });

  it("marks a new audio burst after a gap of 300 ms or more", () => {
    const c = clock();
    const r = new LatencyRecorder("m", c.now);
    r.audio();
    c.advance(299);
    r.audio();
    c.advance(300);
    r.audio();
    expect(r.export().events?.map((e) => e.t)).toEqual([1000, 1599]);
  });

  it("records how each function call ended: ok, refused by the pacing guard, illegal, or error", () => {
    const r = new LatencyRecorder("m");
    for (const [id, result] of [
      ["a", { verdict: "best" }],
      ["b", { waitingForPlayer: true, error: "No move was played." }],
      ["c", { verdict: "illegal", reason: "x" }],
      ["d", { error: "no drill in progress" }],
      ["e", null],
    ] as const) {
      r.functionStart(id, "f");
      r.functionEnd(id, result);
    }
    expect(r.export().functionCalls.map((f) => f.outcome)).toEqual(["ok", "refused", "illegal", "error", "ok"]);
  });
});
