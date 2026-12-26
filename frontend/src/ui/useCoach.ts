import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { Chess } from "chess.js";
import { fetchProfile, fetchReport } from "../api";
import { BEST, handleFunctionCall, newCoachState, openPosition, PLAYED, type Arrow, type CoachEffects } from "../coach/functions";
import { spokenMove } from "../chess/facts";
import { AnimationQueue } from "../coach/animQueue";
import { LineHistory, type StepDirection } from "../coach/lineHistory";
import { buildSettings, configFromSearch } from "../voice/settings";
import { AgentSocket, type AgentEvent } from "../voice/agentSocket";
import { Mic, Player } from "../voice/audio";
import { cleanUserLine } from "../voice/transcript";
import { LatencyRecorder } from "../latency/recorder";
import { evalBoard, type EvalBoard } from "../latency/evalBoard";
import type { Profile } from "../profile/types";
import type { Example, Level, Report } from "../types";
import { describeResult } from "./coachText";
import { droppedMove, resolveBoardInput } from "./boardInput";
import { parseMove } from "../chess/moveParse";
import { uciOf } from "../chess/verdict";
import { clockInputError, expireClock } from "../coach/drillClock";
import { voiceOnboarding } from "../voice/onboarding";
import { GuidedPacing, PACED_FUNCTIONS } from "../voice/guidedPacing";
import { habitSummary } from "./habitSummary";

export const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export type VoiceStatus = "idle" | "connecting" | "live" | "error";
export type LineRole = "user" | "assistant" | "coach";
export interface TranscriptLine {
  id: number;
  role: LineRole;
  content: string;
}
export interface Caption {
  text: string;
  /** Set when the caption describes a ply of the line. */
  ply: number | null;
}

/** Functions whose success puts a position on the board, so the app moves to the drill step. */
const BOARD_FUNCTIONS = new Set(["start_drill", "show_mistake", "open_position", "review_attempt", "retry_position"]);

// Returns null for an illegal move so animations stop instead of throwing mid-line.
function afterMove(fen: string, uci: string): string | null {
  try {
    const c = new Chess(fen);
    c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return c.fen();
  } catch {
    return null;
  }
}
const arrowOf = (uci: string, color: string): Arrow => [uci.slice(0, 2), uci.slice(2, 4), color];

export interface CoachOptions {
  /** Called when the coach (voice or a button) puts a drill or example on the board. */
  onBoard?: () => void;
}

export function useCoach(username: string, opts: CoachOptions = {}) {
  const [fen, setFen] = useState(START);
  const visibleFen = useRef(START);
  const showFen = (next: string) => {
    visibleFen.current = next;
    setFen(next);
  };
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const [flash, setFlash] = useState<string[]>([]);
  const [linePos, setLinePos] = useState<{ ply: number; total: number } | null>(null);
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [levels, setLevelsState] = useState<Level[]>(["tricky", "deep"]);
  const [report, setReport] = useState<Report | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [caption, setCaption] = useState<Caption | null>(null);
  const [busy, setBusy] = useState(false);
  const [checkingMove, setCheckingMove] = useState(false);
  const [clockNow, setClockNow] = useState(Date.now);
  const [chatConnecting, setChatConnecting] = useState(false);
  const [narrating, setNarrating] = useState(false);
  /** Pattern of the example shown with show_mistake, so it can be drilled as is. */
  const [shownTag, setShownTag] = useState<string | null>(null);
  const [, bump] = useReducer((x: number) => x + 1, 0);

  const coach = useRef(newCoachState());
  const socket = useRef<AgentSocket | null>(null);
  const sessionReady = useRef(false);
  const connecting = useRef<Promise<AgentSocket> | null>(null);
  const sessionEpoch = useRef(0);
  const voiceWanted = useRef(false);
  const voiceRequest = useRef(0);
  const linesRef = useRef<TranscriptLine[]>([]);
  const sentMessages = useRef<string[]>([]);
  const pacing = useRef(new GuidedPacing());
  const boardInFlight = useRef(false);

  const stopExplanation = () => {
    pacing.current.interrupt();
    setNarrating(false);
  };
  const speakText = (text: string) => {
    if (statusRef.current !== "live" || !socket.current) return;
    player.current?.stop();
    pacing.current.begin(text);
    setNarrating(true);
    recorder.current?.mark("inject");
    socket.current.injectAgentMessage(text);
  };
  const speakResult = (name: string, result: unknown) => {
    if (statusRef.current !== "live" || !socket.current || !PACED_FUNCTIONS.has(name)) return;
    if (name === "start_clock") return; // Preserve the short decision budget for the player.
    if (result && typeof result === "object" && "waitingForPlayer" in result) return;
    const actualName = result && typeof result === "object" && "yourMove" in result ? "try_move" : name;
    const text = describeResult(actualName, result);
    if (!text) return;
    speakText(text);
  };
  const mic = useRef<Mic | null>(null);
  const player = useRef<Player | null>(null);
  const recorder = useRef<LatencyRecorder | null>(null);
  const cancelled = useRef(new Set<string>());
  const queue = useRef(new AnimationQueue());
  const history = useRef(new LineHistory());
  const reportReq = useRef(0);
  const lineId = useRef(0);
  const stepping = useRef(false);
  const submitting = useRef(false);
  const manualDrop = useRef<{ fen: string; uci: string } | null>(null);
  const verifiedMove = useRef<{ fen: string; uci: string; result: unknown } | null>(null);
  /** Caption per board frame of the current line, so stepping back shows what was said there. */
  const frameCaptions = useRef(new Map<number, string>());
  const userRef = useRef(username);
  userRef.current = username;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const statusRef = useRef(status);
  statusRef.current = status;

  const addLine = (role: LineRole, content: string) => {
    const next = [...linesRef.current, { id: ++lineId.current, role, content }];
    linesRef.current = next;
    setLines(next);
  };
  const syncLinePos = () => setLinePos(history.current.position.total > 0 ? { ...history.current.position } : null);

  const clearBoard = () => {
    queue.current.cancel();
    showFen(START);
    verifiedMove.current = null;
    manualDrop.current = null;
    setArrows([]);
    setFlash([]);
    setCaption(null);
    history.current.reset({ fen: START, arrows: [] });
    setLinePos(null);
  };

  const effects: CoachEffects = {
    fetchProfile: async () => coach.current.profile ?? fetchProfile(userRef.current),
    fetchReport: async (lv) => {
      const req = ++reportReq.current;
      const r = await fetchReport(userRef.current, lv);
      if (req === reportReq.current) setReport(r);
      return r;
    },
    // Setting a static position (reset, drill, show) cancels any running animation.
    showPosition: (f, a) => {
      queue.current.cancel();
      showFen(f);
      setArrows(a ?? []);
      setFlash([]);
      history.current.reset({ fen: f, arrows: a ?? [] });
      syncLinePos();
    },
    animateLine: (f, ucis, colors) =>
      queue.current.run(async (ctx) => {
        let cur = f;
        history.current.begin(f);
        showFen(cur);
        setFlash([]);
        for (let k = 0; k < ucis.length; k++) {
          const u = ucis[k];
          const color = Array.isArray(colors) ? (colors[k] ?? colors[colors.length - 1]) : colors;
          const a = [arrowOf(u, color)];
          setArrows(a);
          await ctx.sleep(450);
          if (ctx.cancelled()) return;
          const next = afterMove(cur, u);
          if (!next) return;
          cur = next;
          showFen(cur);
          history.current.push({ fen: cur, arrows: a });
          syncLinePos();
          await ctx.sleep(450);
          if (ctx.cancelled()) return;
        }
      }),
    flashMove: (f, uci) => {
      const drop = manualDrop.current;
      manualDrop.current = null;
      if (drop?.fen === f && drop.uci === uci) {
        queue.current.cancel();
        const arrows = [arrowOf(uci, PLAYED)];
        const next = afterMove(f, uci) ?? f;
        history.current.reset({ fen: f, arrows: [] });
        history.current.push({ fen: next, arrows });
        showFen(next);
        setArrows(arrows);
        setFlash([]);
        syncLinePos();
        return Promise.resolve();
      }
      return queue.current.run(async (ctx) => {
        history.current.reset({ fen: f, arrows: [] });
        showFen(f);
        setArrows([arrowOf(uci, PLAYED)]);
        setFlash([uci.slice(0, 2), uci.slice(2, 4)]);
        await ctx.sleep(600);
        if (ctx.cancelled()) return;
        setFlash([]);
        const next = afterMove(f, uci) ?? f;
        setArrows([arrowOf(uci, PLAYED)]);
        showFen(next);
        history.current.push({ fen: next, arrows: [arrowOf(uci, PLAYED)] });
        syncLinePos();
      });
    },
    // Any failure (backend down, network error, bad body) means "no engine answer".
    analyze: async (f) => {
      try {
        const t0 = Date.now();
        const res = await fetch("/engine/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fen: f }),
        });
        const serverMs = Number(res.headers.get("X-Engine-Ms"));
        recorder.current?.engine(Date.now() - t0, Number.isFinite(serverMs) ? serverMs : null, res.headers.get("X-Cache") === "HIT");
        if (!res.ok) return null;
        return (await res.json()) as { bestUci: string; scoreCp: number; pv: string[] };
      } catch {
        return null;
      }
    },
    setLevels: (lv) => {
      setLevelsState(lv);
      coach.current.lastShown = null;
      setShownTag(null);
      clearBoard();
    },
    step: (dir) => {
      const frame = history.current.step(dir);
      if (!frame) return null;
      queue.current.cancel();
      showFen(frame.fen);
      setArrows(frame.arrows);
      setFlash([]);
      syncLinePos();
      return { fen: frame.fen, ...history.current.position };
    },
  };

  /** Every coach function goes through here, from voice or from a button, so the screen reflects its result. */
  async function run(name: string, args: Record<string, unknown> = {}, viaVoice = false): Promise<unknown> {
    if (PACED_FUNCTIONS.has(name)) {
      pacing.current.tick(player.current?.remainingMs ?? 0);
      if (boardInFlight.current || pacing.current.speaking || (viaVoice && !pacing.current.consumeTurn()))
        return {
          waitingForPlayer: true,
          error:
            "No move was played. Wait for the explanation to finish and for the player's next request. Do not call more board functions or describe unseen moves.",
        };
      boardInFlight.current = true;
    }
    if (!["get_profile", "get_report", "get_hint", "play_move", "try_move"].includes(name)) verifiedMove.current = null;
    const checking = name === "play_move" || name === "try_move";
    if (checking) setCheckingMove(true);
    const isNext = name === "next_move";
    if (isNext) stepping.current = true;
    if (!viaVoice) setBusy(true);
    let result: unknown;
    try {
      result = await handleFunctionCall(name, args, coach.current, effects);
    } catch (err) {
      result = { error: err instanceof Error ? err.message : String(err) };
    } finally {
      if (PACED_FUNCTIONS.has(name)) boardInFlight.current = false;
      if (checking) setCheckingMove(false);
      if (isNext) stepping.current = false;
      if (!viaVoice) setBusy(false);
    }
    const text = describeResult(name, result);
    const failed = !!result && typeof result === "object" && "error" in (result as object);
    if (text && name !== "get_report" && name !== "get_profile" && name !== "set_levels" && name !== "step_line") {
      const ply = isNext && !failed ? Number((result as { ply?: number }).ply ?? 0) || null : null;
      setCaption({ text, ply });
      const at = history.current.position.ply;
      const illegal = (result as { verdict?: string }).verdict === "illegal";
      if (!failed && !illegal) {
        if (isNext || name === "get_hint" || name === "reveal_answer") frameCaptions.current.set(at, text);
        else frameCaptions.current = new Map([[at, text]]);
      }
      // In typed mode the transcript is the coach's voice; with voice on the agent speaks for itself.
      if (!viaVoice && statusRef.current !== "live") addLine("coach", text);
    }
    if (!failed && name === "step_line") {
      const said = frameCaptions.current.get(history.current.position.ply);
      if (said) setCaption({ text: said, ply: history.current.position.ply });
    }
    if (!failed && name === "show_mistake") setShownTag(String(args.tag ?? "") || null);
    if (!failed && BOARD_FUNCTIONS.has(name)) optsRef.current.onBoard?.();
    if (!viaVoice) speakResult(name, result);
    bump();
    return result;
  }

  function stepUi(dir: StepDirection) {
    if (pacing.current.speaking) return;
    const r = effects.step(dir);
    const d = coach.current.drill;
    if (r && d) {
      d.exploreFen = r.fen; // try_move refuses when the opponent is to move there
      d.awaitingReply = false;
    }
    const said = r ? frameCaptions.current.get(r.ply) : undefined;
    if (said) setCaption({ text: said, ply: r!.ply });
    if (said && statusRef.current === "live" && socket.current) {
      player.current?.stop();
      pacing.current.begin(said);
      setNarrating(true);
      recorder.current?.mark("inject");
      socket.current.injectAgentMessage(said);
    }
    bump();
  }

  /** Forward through what was already shown, then one more ply of the pending line. */
  async function next() {
    if (stepping.current || pacing.current.speaking) return;
    const pos = history.current.position;
    if (pos.ply < pos.total) return stepUi("forward");
    if (coach.current.pending) await run("next_move");
  }
  const prev = () => stepUi("back");

  async function onEvent(e: AgentEvent, s: AgentSocket) {
    recorder.current?.record(e);
    switch (e.type) {
      case "ConversationText": {
        const role = String(e.role) === "user" ? "user" : "assistant";
        if (role === "user" && String(e.content).startsWith("Verified move result:")) break;
        if (role === "user" && String(e.content).startsWith("Clock event:")) break;
        if (role === "user" && String(e.content).startsWith("Board event:")) break;
        const echo = role === "user" ? sentMessages.current.indexOf(String(e.content)) : -1;
        if (echo >= 0) {
          sentMessages.current.splice(echo, 1);
          // Deepgram announces injected text with UserStartedSpeaking, which cancelled the turn sendMessage granted.
          pacing.current.userTurn();
          break;
        }
        const content = role === "user" ? cleanUserLine(String(e.content), coach.current.drill?.exploreFen ?? null) : String(e.content);
        if (role === "assistant" && content) pacing.current.text(content);
        if (role === "user" && content) pacing.current.userTurn();
        if (
          role === "user" &&
          content &&
          coach.current.drill?.clock?.status === "running" &&
          resolveBoardInput(coach.current, visibleFen.current, content)
        ) {
          void playTyped(content);
          break;
        }
        if (content) addLine(role, content);
        break;
      }
      case "UserStartedSpeaking":
        player.current?.stop();
        stopExplanation();
        break;
      case "AgentAudioDone":
        pacing.current.audioDone();
        break;
      case "FunctionCallCancelled":
        for (const f of (e.functions as { id: string }[]) ?? []) cancelled.current.add(f.id);
        break;
      case "FunctionCallRequest":
        for (const f of (e.functions as { id: string; name: string; arguments: string; client_side: boolean }[]) ?? []) {
          if (!f.client_side) continue;
          recorder.current?.functionStart(f.id, f.name);
          let args: Record<string, unknown> = {};
          try {
            args = JSON.parse(f.arguments || "{}");
          } catch {
            // run with no arguments; the function reports what is missing
          }
          let result: unknown;
          if (f.name === "play_move" || f.name === "try_move") {
            const saved = verifiedMove.current;
            const parsed = saved ? parseMove(saved.fen, String(args.move ?? "")) : null;
            if (saved && parsed && uciOf(parsed) === saved.uci) {
              result = { ...(saved.result as object), waitingForPlayer: true, alreadyHandled: true };
              verifiedMove.current = null;
            } else if (submitting.current || checkingMove) {
              result = { error: "The app is checking a move. Wait for its verified result." };
            } else {
              const input = resolveBoardInput(coach.current, visibleFen.current, String(args.move ?? ""));
              if (input) {
                if (input.name === "try_move" && coach.current.drill) {
                  coach.current.pending = null;
                  coach.current.drill.exploreFen = input.fen;
                  coach.current.drill.awaitingReply = false;
                }
                result = await run(input.name, { move: input.uci }, true);
              } else
                result = {
                  verdict: "illegal",
                  reason: "I couldn't match that phrase to one legal move on the current board. Please name the piece and destination.",
                };
            }
          } else {
            if (!["get_profile", "get_report", "get_hint"].includes(f.name)) verifiedMove.current = null;
            result = await run(f.name, args, true);
          }
          recorder.current?.functionEnd(f.id, result);
          if (!cancelled.current.has(f.id)) {
            const habitText = f.name === "get_report"
              ? habitSummary([...linesRef.current].reverse().find(line => line.role === "user")?.content ?? "", result)
              : null;
            const narrated =
              statusRef.current === "live" &&
              (PACED_FUNCTIONS.has(f.name) || !!habitText) &&
              !(result && typeof result === "object" && "waitingForPlayer" in result);
            recorder.current?.mark("respond", f.name);
            s.respond(
              f.id,
              f.name,
              JSON.stringify(
                narrated
                  ? {
                      ...(result as object),
                      appNarrated: true,
                    instruction: f.name==="start_clock" ? "The clock is now running on screen. Stay silent during the player's thinking time and wait for their move." :
                      "The app speaks the verified explanation. Do not add speech, repeat it, or call another board function. Wait for the player's next request.",
                    }
                  : result,
              ),
            );
            if (narrated) {
              if (habitText) speakText(habitText);
              else speakResult(f.name, result);
            }
          }
        }
        break;
      case "Error":
        closeSession();
        setVoiceError(String(e.description ?? "The voice service reported an error"));
        setStatus("error");
        break;
    }
  }
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  function connectAgent(): Promise<AgentSocket> {
    if (socket.current && sessionReady.current) return Promise.resolve(socket.current);
    if (connecting.current) return connecting.current;
    const epoch = sessionEpoch.current;
    const user = userRef.current;
    const prior = [...linesRef.current];
    const d = coach.current.drill;
    const note = d
      ? `Current pattern: ${d.tag}; ${d.solved ? "solved" : d.revealed ? "answer shown" : "awaiting a move"}; hints used: ${d.hintsGiven}; clock: ${d.clock?.status ?? "none"}. The visible board and drill are preserved. Ask functions for any chess facts; never restart the drill unless requested.`
      : undefined;
    setChatConnecting(true);
    setVoiceError(null);
    const task = (async () => {
      const res = await fetch("/voice/token");
      let body: { token?: string; error?: string };
      try {
        body = await res.json();
      } catch {
        throw new Error(`Coach is unavailable right now (server answered ${res.status})`);
      }
      if (!res.ok) throw new Error(body.error ?? `Coach token request failed (${res.status})`);
      if (typeof body.token !== "string" || !body.token) throw new Error("The coach token response was empty");
      if (epoch !== sessionEpoch.current) throw new Error("The player session changed");
      const { config, label } = configFromSearch(window.location.search, import.meta.env.DEV);
      recorder.current ??= new LatencyRecorder(`${config.thinkProvider}:${config.thinkModel}`, Date.now, label);
      // Labeled dev runs expose the recorder to scripts/replay_voice.mjs.
      if (label) {
        const w = window as unknown as { __bpRecorder?: LatencyRecorder; __bpBoard?: () => EvalBoard };
        w.__bpRecorder = recorder.current;
        w.__bpBoard = () => evalBoard(visibleFen.current, coach.current.drill);
      }
      const s: AgentSocket = new AgentSocket(buildSettings(config, user, { history: prior, note, silent: true }), {
        onEvent: (event) => {
          if (socket.current === s) void onEventRef.current(event, s);
        },
        onAudio: (chunk) => {
          if (socket.current === s && voiceWanted.current) {
            recorder.current?.audio();
            pacing.current.audio();
            player.current?.play(chunk);
          }
        },
        onClose: (reason) => {
          if (socket.current !== s) return;
          sessionReady.current = false;
          socket.current = null;
          const wasVoice = voiceWanted.current;
          stopVoice();
          if (wasVoice) setStatus("error");
          setVoiceError(`Coach disconnected: ${reason}. Send a message or reconnect voice to continue.`);
        },
      });
      socket.current = s;
      try {
        await s.connect(body.token);
      } catch (err) {
        if (socket.current === s) socket.current = null;
        s.close();
        throw err;
      }
      if (epoch !== sessionEpoch.current || socket.current !== s) {
        s.close();
        throw new Error("The player session changed");
      }
      sessionReady.current = true;
      return s;
    })();
    connecting.current = task;
    void task
      .finally(() => {
        if (connecting.current === task) {
          connecting.current = null;
          setChatConnecting(false);
        }
      })
      .catch(() => {});
    return task;
  }

  async function startVoice() {
    if (voiceWanted.current) return;
    voiceWanted.current = true;
    const request = ++voiceRequest.current;
    setVoiceError(null);
    setStatus("connecting");
    let capture: Mic | undefined;
    try {
      player.current ??= new Player();
      await player.current.resume();
      const agent = await connectAgent();
      if (!voiceWanted.current || request !== voiceRequest.current) return;
      capture = new Mic();
      mic.current = capture;
      await capture.start((pcm) => {
        if (voiceWanted.current && socket.current === agent) agent.sendAudio(pcm);
      });
      if (!voiceWanted.current || request !== voiceRequest.current) {
        capture.stop();
        return;
      }
      setStatus("live");
      const onboarding = voiceOnboarding(coach.current);
      // UpdatePrompt appends to the initial instructions; send only the latest context.
      agent.updatePrompt(onboarding.context);
      agent.injectAgentMessage(onboarding.introduction);
    } catch (err) {
      capture?.stop();
      if (request !== voiceRequest.current) return;
      stopVoice();
      setVoiceError(err instanceof Error ? err.message : String(err));
      setStatus("error");
    }
  }

  // Stopping voice mutes audio and releases the microphone; typed chat keeps its live conversation.
  function stopVoice() {
    voiceWanted.current = false;
    voiceRequest.current++;
    mic.current?.stop();
    player.current?.stop();
    stopExplanation();
    setStatus("idle");
  }

  function closeSession() {
    stopVoice();
    sessionEpoch.current++;
    sessionReady.current = false;
    connecting.current = null;
    const old = socket.current;
    socket.current = null;
    old?.close();
    setChatConnecting(false);
  }

  function exportSession() {
    const data = recorder.current?.export();
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `voice-session-${data.model.replace(/[^a-z0-9.-]+/gi, "_")}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** With voice on, button presses are said to the coach so it stays in charge of the conversation. */
  const say = (text: string) => {
    if (statusRef.current !== "live" || !socket.current) return false;
    recorder.current?.mark("inject_user");
    socket.current.injectUserMessage(text);
    return true;
  };

  async function playTyped(move: string) {
    const m = move.trim();
    if (!m || submitting.current || checkingMove || pacing.current.speaking) return;
    addLine("user", m);
    const clockError = clockInputError(coach.current.drill?.clock);
    if (clockError) {
      addLine("coach", clockError);
      bump();
      return;
    }
    const input = resolveBoardInput(coach.current, visibleFen.current, m);
    if (!input) {
      manualDrop.current = null;
      const reason =
        "I couldn't match that to a legal move on this board. Check whose turn it is, or use Reset to retry the original position.";
      addLine("coach", reason);
      setCaption({ text: reason, ply: null });
      return;
    }
    submitting.current = true;
    verifiedMove.current = null;
    try {
      if (input.name === "try_move" && coach.current.drill) {
        coach.current.pending = null;
        coach.current.drill.exploreFen = input.fen;
        coach.current.drill.awaitingReply = false;
      }
      const result = await run(input.name, { move: input.uci });
      if (statusRef.current === "live" && socket.current) {
        verifiedMove.current = { fen: input.fen, uci: input.uci, result };
      }
    } finally {
      submitting.current = false;
      manualDrop.current = null;
    }
  }

  function playBoard(from: string, to: string, promotion = "q"): boolean {
    if (submitting.current || busy || checkingMove || pacing.current.speaking) return false;
    if (clockInputError(coach.current.drill?.clock)) {
      bump();
      return false;
    }
    const move = droppedMove(visibleFen.current, from, to, promotion);
    const input = move ? resolveBoardInput(coach.current, visibleFen.current, move) : null;
    if (!input) return false;
    manualDrop.current = { fen: input.fen, uci: input.uci };
    void playTyped(input.san);
    return true;
  }

  async function sendMessage(text: string) {
    const message = text.trim();
    if (!message) return false;
    player.current?.stop();
    stopExplanation();
    pacing.current.userTurn();
    const epoch = sessionEpoch.current;
    const connection = connectAgent();
    addLine("user", message);
    try {
      const agent = await connection;
      if (sessionEpoch.current !== epoch) return false;
      sentMessages.current.push(message);
      recorder.current?.mark("inject_user");
      agent.injectUserMessage(message);
      return true;
    } catch (err) {
      if (sessionEpoch.current === epoch) {
        const reason = err instanceof Error ? err.message : String(err);
        setVoiceError(reason);
        addLine("coach", `Couldn't send that message. ${reason}. Please try again.`);
      }
      return false;
    }
  }

  const hint = () => (say("Can I have a hint?") ? undefined : void run("get_hint"));
  const reveal = () => (say("Show me the answer.") ? undefined : void run("reveal_answer"));
  const reset = () => (say("Reset the position.") ? undefined : void run("reset_position"));

  const loadReport = useCallback(async (lv: Level[]) => {
    const req = ++reportReq.current;
    setReportError(null);
    try {
      const r = await fetchReport(userRef.current, lv);
      if (req !== reportReq.current) return;
      coach.current.report = r;
      setReport(r);
    } catch (err) {
      if (req !== reportReq.current) return;
      setReport(null);
      setReportError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  async function changeLevels(next: Level[]) {
    const ordered = (["slip", "tricky", "deep"] as Level[]).filter((x) => next.includes(x));
    if (ordered.length === 0) return; // at least one level stays on
    setLevelsState(ordered);
    coach.current.levels = ordered;
    coach.current.report = null;
    coach.current.drill = null;
    coach.current.pending = null;
    coach.current.lastShown = null; // the board goes back to empty, not a stale header over the start position
    setShownTag(null);
    clearBoard();
    bump();
    await loadReport(ordered);
  }

  function setProfile(p: Profile | null) {
    coach.current.profile = p;
  }

  const startDrill = (tag: string) => run("start_drill", { tag });
  /** "See the mistake": a shown example replaces any drill, so the board header matches what is shown. */
  const showMistake = (tag: string) => {
    coach.current.drill = null;
    return run("show_mistake", { tag, index: 0 });
  };

  /**
   * Show one specific example (played move red, stronger move green) without drilling it. Used for
   * clock mistakes, whose examples come from a separate report request and are never drilled.
   */
  function showExample(tag: string, ex: Example) {
    coach.current.drill = null;
    coach.current.pending = null;
    coach.current.lastShown = ex;
    effects.showPosition(ex.fen, [arrowOf(ex.played, PLAYED), arrowOf(ex.best, BEST)]);
    const text = describeResult("show_mistake", { playedSpoken: spokenMove(ex.fen, ex.played), bestSpoken: spokenMove(ex.fen, ex.best) });
    if (text) {
      setCaption({ text, ply: null });
      frameCaptions.current = new Map([[0, text]]);
      if (statusRef.current !== "live") addLine("coach", text);
    }
    setShownTag(tag);
    optsRef.current.onBoard?.();
    bump();
  }

  /** A grid mark: open that exact position as a drill. */
  function openExample(tag: string, ex: Example) {
    const r = openPosition(tag, ex, coach.current, effects);
    const text = describeResult("open_position", r);
    if (text) {
      setCaption({ text, ply: null });
      frameCaptions.current = new Map([[0, text]]);
      if (statusRef.current !== "live") addLine("coach", text);
    }
    optsRef.current.onBoard?.();
    bump();
  }

  // A new player starts a fresh coach: no voice session, board or transcript carries over.
  useEffect(() => {
    closeSession();
    const lv = coach.current.levels;
    coach.current = newCoachState();
    coach.current.levels = lv;
    reportReq.current++;
    setReport(null);
    setReportError(null);
    setLines([]);
    linesRef.current = [];
    sentMessages.current = [];
    setShownTag(null);
    clearBoard();
    bump();
  }, [username]);

  useEffect(
    () => () => {
      queue.current.cancel();
      closeSession();
    },
    [],
  );

  const c = coach.current;
  useEffect(() => {
    if (!narrating) return;
    const timer = window.setInterval(() => {
      const missing = pacing.current.audioMissingSince;
      if (missing !== null && Date.now() - missing > 15000) {
        stopVoice();
        setVoiceError("The move explanation audio did not arrive. Reconnect voice, or keep practicing with the written notes.");
        setStatus("error");
        return;
      }
      pacing.current.tick(player.current?.remainingMs ?? 0);
      if (!pacing.current.speaking) setNarrating(false);
    }, 50);
    return () => window.clearInterval(timer);
  }, [narrating]);
  const clock = c.drill?.clock;
  useEffect(() => {
    if (clock?.status !== "running") return;
    const update = () => {
      const now = Date.now();
      setClockNow(now);
      if (!expireClock(clock, now)) return;
      const message = "Time's up. Retry the position, or keep practicing without the clock.";
      addLine("coach", message);
      setCaption({ text: message, ply: null });
      if (sessionReady.current)
        recorder.current?.mark("inject_user");
        socket.current?.injectUserMessage(
          "Clock event: Time is up. Do not reveal the answer. Offer reset_position to retry or untimed_practice to continue without time pressure.",
        );
      bump();
    };
    const timer = window.setInterval(update, 100);
    update();
    return () => window.clearInterval(timer);
  }, [clock, clock?.status]);
  const pendingLeft = c.pending ? c.pending.plies.length - c.pending.next : 0;
  return {
    fen,
    arrows,
    flash,
    linePos,
    pendingLeft,
    caption,
    lines,
    status,
    voiceError,
    levels,
    report,
    reportError,
    busy,
    checkingMove,
    narrating,
    clockNow,
    chatConnecting,
    drill: c.drill,
    lastShown: c.lastShown,
    shownTag,
    canExport: !!recorder.current,
    actions: {
      next,
      prev,
      playTyped,
      playBoard,
      sendMessage,
      startClock: () => run("start_clock"),
      untimedPractice: () => run("untimed_practice"),
      retryClock: () => run("reset_position"),
      reviewAttempt: () => run("review_attempt"),
      retryPosition: () => run("retry_position"),
      hint,
      reveal,
      reset,
      startVoice,
      stopVoice,
      exportSession,
      loadReport,
      changeLevels,
      setProfile,
      startDrill,
      showMistake,
      showExample,
      openExample,
    },
  };
}

export type Coach = ReturnType<typeof useCoach>;
