"""Correctness gate for recorded voice sessions (spec 1.3).

A think model passes only if, in every session:
  1. every move the player proposes reaches play_move or try_move (code decides legality), and
  2. it never takes more than one board action per user turn, and
  3. (with the eval script's expectations) every explicit request reaches its function, e.g. a hint request
     calls get_hint. Only requests whose function never depends on board state are listed in the script.
Coach lines that mention a square in a turn with no function call are listed for manual review: they may be
fine (repeating an earlier result) or an invented claim.

Usage: python -m blunderprint_ml.voice_gate results/voice_sessions [--script docs/eval/voice-script.json]
"""
import argparse
import json
import os
import re

MOVE_FUNCTIONS = {"play_move", "try_move"}
BOARD_FUNCTIONS = {"play_move", "try_move", "next_move", "step_line", "explain_line", "show_mistake", "start_drill",
                   "reveal_answer", "review_attempt", "retry_position", "reset_position", "start_clock", "undo_move",
                   "load_position"}
# Lines the app injects as "user" messages; they are board events, not the player speaking.
APP_PREFIXES = ("Verified move result:", "Board event:", "Clock event:")

_SAN = re.compile(r"\b(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h]x[a-h][1-8]|[a-h][1-8](?:=[QRBN])?)[+#]?(?![\w])")
_CASTLE = re.compile(r"\b(?:O-O(?:-O)?|0-0(?:-0)?|castles?\s+(?:king|queen)side|castle)\b", re.I)
_SPOKEN = re.compile(r"\b(?:king|queen|rook|bishop|knight|pawn)\s+(?:to|takes|on|captures)?\s*[a-h]\s?[1-8]\b", re.I)
_PIECE_SQUARE = re.compile(r"\b(?:king|queen|rook|bishop|knight|pawn)\s+[a-h][1-8]\b", re.I)
_SQUARE = re.compile(r"\b[a-h][1-8]\b")


def is_proposed_move(text: str) -> bool:
    return bool(_SAN.search(text) or _CASTLE.search(text) or _SPOKEN.search(text) or _PIECE_SQUARE.search(text))


def _turns(timeline: list[dict]) -> list[dict]:
    """Split the timeline at every user line (spoken or app-injected)."""
    turns: list[dict] = []
    for ev in timeline:
        if ev["kind"] == "user":
            turns.append({"user": ev["text"], "functions": [], "assistant": []})
        elif turns:
            (turns[-1]["functions"] if ev["kind"] == "function" else turns[-1]["assistant"]).append(ev["text"])
    return turns


def check_session(session: dict, expect: dict[str, list[str]] | None = None) -> dict:
    """expect maps a script turn number (1-based, counting only the player's lines) to the functions that
    satisfy it."""
    turns = _turns(session.get("timeline", []))
    unhandled, chained, unbacked, missed = [], [], [], []
    spoken = 0
    for i, t in enumerate(turns):
        board = [f for f in t["functions"] if f in BOARD_FUNCTIONS]
        if len(board) > 1:
            chained.append(board)
        injected = t["user"].startswith(APP_PREFIXES)
        if not injected:
            spoken += 1
            want = (expect or {}).get(str(spoken))
            # App-injected lines that follow belong to this request (e.g. the verified result of a move).
            called = [f for j in range(i, len(turns)) if j == i or turns[j]["user"].startswith(APP_PREFIXES)
                      for f in turns[j]["functions"]] if want else []
            if want and not set(want) & set(called):
                missed.append({"turn": spoken, "text": t["user"], "expected": want, "called": called})
        if not injected and is_proposed_move(t["user"]) and not MOVE_FUNCTIONS & set(t["functions"]):
            nxt = turns[i + 1]["user"] if i + 1 < len(turns) else ""
            if not nxt.startswith("Verified move result:"):
                unhandled.append(t["user"])
        if not t["functions"]:
            unbacked += [a for a in t["assistant"] if _SQUARE.search(a)]
    return {"passed": not unhandled and not chained and not missed, "unhandled_moves": unhandled,
            "chained_turns": chained, "missed_requests": missed, "unbacked_square_mentions": unbacked,
            "user_turns": len(turns)}


def check_sessions(sessions: list[dict], expect: dict[str, list[str]] | None = None) -> dict:
    """Per model: passed only if every session passed."""
    out: dict[str, dict] = {}
    for s in sessions:
        r = check_session(s, expect)
        m = out.setdefault(s["model"], {"passed": True, "sessions": 0, "unhandled_moves": [], "chained_turns": [],
                                        "missed_requests": [], "unbacked_square_mentions": []})
        m["sessions"] += 1
        m["passed"] = m["passed"] and r["passed"]
        for k in ("unhandled_moves", "chained_turns", "missed_requests", "unbacked_square_mentions"):
            m[k] += r[k]
    return out


def load_expect(script_path: str | None) -> dict[str, list[str]] | None:
    if not script_path:
        return None
    with open(script_path) as f:
        return json.load(f).get("expect")


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("sessions_dir")
    ap.add_argument("--script", help="eval script whose 'expect' map lists the function each request must call")
    args = ap.parse_args(argv)
    sessions = []
    for n in sorted(os.listdir(args.sessions_dir)):
        if n.endswith(".json"):
            with open(os.path.join(args.sessions_dir, n)) as f:
                sessions.append(json.load(f))
    result = check_sessions(sessions, load_expect(args.script))
    print(json.dumps(result, indent=2))
    return result


if __name__ == "__main__":
    main()
