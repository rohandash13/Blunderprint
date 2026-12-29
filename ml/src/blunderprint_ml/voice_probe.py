"""Second-pass probe (plan phase 2, S0): where does an app-narrated function turn spend its time?

For each player turn it measures the time to the function request, then from the app's FunctionCallResponse
("respond") and its InjectAgentMessage ("inject") to the first reply audio, and whether the agent started thinking
again after the response. If narrated turns wait about one model pass after "respond" even though the app spoke,
the agent is running a silent second pass before the injected speech plays.

Usage: python -m blunderprint_ml.voice_probe results/voice_sessions/s0-probe [--out results/voice_probe.json]
"""
import argparse
import json
import os

import numpy as np

APP_PREFIXES = ("Verified move result:", "Board event:", "Clock event:")


def _first(events: list[dict], kind: str, start: float, end: float) -> float | None:
    ts = [e["t"] for e in events if e["type"] == kind and start <= e["t"] < end]
    return min(ts) if ts else None


def probe_session(session: dict) -> list[dict]:
    timeline = session.get("timeline", [])
    events = sorted(session.get("events", []), key=lambda e: e["t"])
    starts = [(e["t"], e["text"]) for e in timeline if e["kind"] == "user" and not e["text"].startswith(APP_PREFIXES)]
    out = []
    for i, (t0, text) in enumerate(starts):
        t1 = starts[i + 1][0] if i + 1 < len(starts) else float("inf")
        fns = [e["text"] for e in timeline if e["kind"] == "function" and t0 <= e["t"] < t1]
        audio = _first(events, "audio", t0, t1)
        req = _first(events, "FunctionCallRequest", t0, t1)
        respond = _first(events, "respond", t0, t1)
        inject = _first(events, "inject", t0, t1)
        thinking = respond is not None and _first(events, "AgentThinking", respond, audio if audio else t1) is not None
        out.append({
            "text": text,
            "function": fns[0] if fns else None,
            "narrated": inject is not None and bool(fns),
            "wait_ms": audio - t0 if audio is not None else None,
            "to_request_ms": req - t0 if req is not None else None,
            "respond_to_audio_ms": audio - respond if audio is not None and respond is not None else None,
            "inject_to_audio_ms": audio - inject if audio is not None and inject is not None else None,
            "thinking_after_respond": thinking,
            "refused": sum(1 for e in events if e["type"] == "InjectionRefused" and t0 <= e["t"] < t1),
        })
    return out


def _pct(values: list[float]) -> dict | None:
    if not values:
        return None
    a = np.asarray(values, dtype=float)
    return {"p50": round(float(np.percentile(a, 50)), 1), "p95": round(float(np.percentile(a, 95)), 1), "n": int(a.size)}


def summarize_probe(turns: list[dict]) -> dict:
    groups = {
        "narrated": [t for t in turns if t["function"] and t["narrated"]],
        "plain_function": [t for t in turns if t["function"] and not t["narrated"]],
        "no_function": [t for t in turns if not t["function"]],
    }
    out = {}
    for name, ts in groups.items():
        g = {"n": len(ts)}
        for k in ("wait_ms", "to_request_ms", "respond_to_audio_ms", "inject_to_audio_ms"):
            g[k] = _pct([t[k] for t in ts if t.get(k) is not None])
        if ts:
            g["thinking_after_respond_rate"] = round(sum(t["thinking_after_respond"] for t in ts) / len(ts), 3)
            g["refused"] = sum(t["refused"] for t in ts)
        out[name] = g
    return out


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("sessions_dir")
    ap.add_argument("--out", default=None)
    args = ap.parse_args(argv)
    turns: list[dict] = []
    names = sorted(n for n in os.listdir(args.sessions_dir) if n.endswith(".json"))
    for n in names:
        with open(os.path.join(args.sessions_dir, n)) as f:
            turns += probe_session(json.load(f))
    result = {"sessions": names, "summary": summarize_probe(turns), "turns": turns}
    if args.out:
        with open(args.out, "w") as f:
            json.dump(result, f, indent=2)
    print(json.dumps(result["summary"], indent=2))
    return result


if __name__ == "__main__":
    main()
