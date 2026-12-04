# Voice latency script

`voice-script.json` is the fixed conversation used to compare think models (spec
`docs/design/specs/2026-12-03-sparring-and-product-design.md`, section 1). It covers:
- profile and report questions (`get_profile`, `get_report`);
- drill moves (`play_move`, which calls the engine);
- what-ifs (`try_move`);
- hints, "why", navigation, time trouble, and a goodbye.

Some moves are deliberately wrong or illegal in the drill position. The point is that every proposed move reaches
`play_move` or `try_move`, which the correctness gate checks; the moves don't need to be good.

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
python -m blunderprint_ml.voice_latency results/voice_sessions --out results/voice_latency.json   # from ml/, PYTHONPATH=src
```
