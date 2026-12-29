# Voice latency script

`voice-script.json` is the fixed conversation used to compare think models (spec
`docs/design/specs/2026-12-03-sparring-and-product-design.md`, section 1). It covers:
- profile and report questions (`get_profile`, `get_report`);
- drill moves (`play_move`, which calls the engine);
- what-ifs (`try_move`);
- hints, "why", navigation, time trouble, and a goodbye.

Some moves are deliberately wrong or illegal in the drill position. The point is that every proposed move reaches
`play_move` or `try_move`, which the correctness gate checks; the moves don't need to be good.

`expect` maps a turn number (counting only the player's lines) to the functions that satisfy it. It lists only
requests whose function never depends on board state: a hint request must call `get_hint` and "Go back" must
call `step_line`, whatever happened before. Turns such as "Why is that wrong?" are left out, because the right
call depends on whether the move before it was legal. With `--script`, the gate fails a session that misses
any listed request. That catches a model that answers in words ("there's nothing to go back from") instead of
calling the function.

## How a run works

`scripts/replay_voice.mjs` starts headless Chrome with a silent fake microphone and opens the dev app with
`?think=<provider>:<model>&label=<run>`. It then:
1. clicks **Try Knight_ofthelight73 → Drill this pattern → Start voice**;
2. sends each turn through the conversation box, waiting until the coach has been quiet for 4 s (at most 45 s);
3. saves the recorder's session to `results/voice_sessions/<run>.json`.

Turns are sent as text, so speech-to-text time is not part of the comparison. Every model hears the same input
through the same nova-3 listener, so leaving STT out keeps runs reproducible without changing the ranking. The
reply audio is real: perceived wait runs from the coach receiving the turn to the first audio chunk, and includes
LLM time, function and engine time, and TTS start-up.

```bash
cd frontend && BLUNDERPRINT_API=https://blunderprint-api-as12.onrender.com npx vite --port 5173 --strictPort
node scripts/replay_voice.mjs --think open_ai:gpt-4o-mini --run gpt-4o-mini-1
python -m blunderprint_ml.voice_latency ../results/voice_sessions --out ../results/voice_latency.json \n  --script ../docs/eval/voice-script.json   # from ml/, PYTHONPATH=src
```

## Sessions recorded before the typed-turn fix

Deepgram announces a message sent with `InjectUserMessage` as `UserStartedSpeaking`. The app read that as an
interruption and cancelled the one board action the message had just been granted, so board functions called for typed
turns were refused. The script sends every turn as text, so it hit this on every board turn.

- `results/voice_sessions/s0-probe-v2/gpt-4o-mini-v2-1.json` recorded outcomes: 24 of 27 function calls were refused.
- Earlier sessions recorded no outcomes. In all of them `play_move` and `try_move` returned in 4 to 29 ms with no
  engine request, which fits a refusal; after the fix, the same call took about 0.9 s.

Treat the board-turn waits, and the model comparison built on them, as provisional until the script is rerun. Turns
without a board function were not affected directly, though the conversation around them was.
