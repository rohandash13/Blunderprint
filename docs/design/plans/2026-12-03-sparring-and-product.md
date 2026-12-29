# Plan: Sparring Coach, Voice Latency, Front Door, Progress, Login

**Spec:** `docs/design/specs/2026-12-03-sparring-and-product-design.md`
**Rules:**
- Write tests first.
- Stage files by explicit path.
- Never print or commit `.env`.
- Every README number comes from a script and a file in `results/`.
- One branch and PR per phase.
- Leave `scripts/hw_ceiling.py` and `results/hw_ceiling_ac.json` untracked.

**Verification commands:**
- frontend: `cd frontend && npx vitest run && npm run build` (226 passing at baseline);
- ML: `cd ml && PYTHONPATH=src .venv/Scripts/python -m pytest -q` (81 passing);
- backend: `cd backend && mvn -q test` (needs Docker for Testcontainers).

---

## Phase 1: Voice latency (`feat/voice-latency`)

**L1. Session recording.**
- Extend `frontend/src/latency/recorder.ts` to record function calls with start and end times, the think model, and
  the perceived wait (`UserStartedSpeaking` → first agent audio chunk).
- `?latency=1` enables recording; Stop downloads the session JSON.
- Tests: `recorder.test.ts` covers perceived-wait pairing, function timing, and the export shape.

**L2. Test script and replay.**
- `docs/eval/voice-script.md`: about 30 turns covering profile, report, drill moves, what-ifs, hints, why, and
  navigation.
- Record the clips once into `docs/eval/clips/` (WAV, my voice).
- `scripts/replay_voice.mjs` drives headless Chrome with a fake microphone from the clips, then saves each session to
  `results/voice_sessions/`.

**L3. Engine timing.**
- `EngineController` logs server time and whether the result was a cache hit (`X-Engine-Ms`, `X-Cache` headers).
- Test: `EngineControllerTest` asserts the headers.

**L4. Baseline.**
- Run gpt-4o-mini × 2 on the unmodified prompt.
- Run `voice_latency` to write `results/voice_latency.json` (baseline section).

**L5. Prompt split.**
- `settings.ts` gets `coreRules()` (target under 700 tokens) plus `modeRules(mode)`.
- `useCoach.ts` sends `UpdatePrompt` on mode change.
- History is trimmed to 24 turns plus a state note. Functions are filtered by mode.
- Tests: `settings.test.ts` checks the token budget of the core (estimated at 4 chars per token), checks each mode's
  function list, and runs the existing behavior tests unchanged.

**L6. Filler.**
- When a function takes more than 600 ms, send `InjectAgentMessage` with a short line, at most once per turn.
- Tests: fake timers in `useCoach` tests.

**L7. Correctness gate.**
- `scripts/check_voice_sessions.py` flags three things:
  - a board claim with no matching function result;
  - a proposed move with no `play_move` or `try_move` call;
  - chained board actions.
- Tests: `ml/tests/test_check_voice_sessions.py` with fixture sessions.

**L8. Model comparison.**
- First, list Deepgram's current think models and estimate the cost; **show the user before running.**
- Run gpt-4o-mini, Claude Haiku and Gemini Flash × 2 each.
- Pick the model per spec 1.3, update `DEFAULT_CONFIG`, and add the README latency row.

**Done:** `results/voice_latency.json` shows baseline and per-model results, the gate passes for the chosen model,
the README is updated, and all suites are green.

**Outcome (merged in PR #14, 2026-12-06).** Where the work differed from the plan above:
- **L2:** turns are sent as text through the coach's question box, not recorded clips, so speech-to-text is outside
  the comparison. STT accuracy gets its own check in S11.
- **L5:** the single prompt was deduplicated (about 1,530 → 990 tokens; function descriptions 900 → 330) instead of
  split by mode. The split and per-mode functions move to phase 2 (S5b), where the modes exist. The cut did not
  change speed (median wait 1.23 s → 1.24 s for gpt-4o-mini).
- **L6:** dropped. Client functions take about 0 ms, so a filler for slow functions would never fire.
- **L7:** the gate lives in `ml/src/blunderprint_ml/voice_gate.py`. It also fails a session that answers an
  explicit request without its function (the script's `expect` map).
- **L8:** gpt-4o-mini kept: median 1.24 s, p95 1.68 s, gate passed. claude-haiku-4-5 was faster (0.80 s) but failed
  the gate; gemini-3.5-flash passed but was slower (1.60 s).
- **Finding that drives phase 2:** a function turn costs two model passes (choose the function ~0.65 s, then the
  reply ~0.6 s). Moves checked in code before the model (board moves) take 0.8 s, while app-narrated functions such
  as `step_line` or `reveal_answer` still take 1.2–1.5 s even though the model is told to stay silent.

---

## Phase 2: Sparring (`feat/sparring`)

> **2026-12-20:** the boss battle (`2026-12-20-boss-battle.md`) now comes first. S0 finishes there as F0.

Phase 2 also carries the latency work phase 1 pointed to (S0, S5a, S5b, S10). Each of those changes is measured on
the eval script before and after, with the gate passing, and is kept only if it lowers the wait.

**S0. Second-pass probe (first, before S5).**
- Hypothesis: for app-narrated functions, Deepgram still runs a second think pass, and the app's injected speech
  plays only after it. That would explain 1.2–1.5 s on narrated turns against 0.8 s for board moves.
- Record `AgentThinking`, `AgentStartedSpeaking`, `AgentAudioDone` and `InjectionRefused` timestamps in the recorder,
  then compare narrated and non-narrated function turns in two gpt-4o-mini sessions.
- If the hypothesis holds, try these, one at a time, and keep the one that lowers the wait without failing the gate:
  1. inject the narration before sending `FunctionCallResponse`;
  2. answer narrated calls with a minimal result (`{ok: true, appNarrated: true}`) so the second pass has nothing
     to say.
- If it doesn't hold, record what the time is spent on and drop this task.
- Tests: recorder tests for the new events; `useCoach` test for the chosen response order.
- Output: a labelled section in `results/voice_latency.json` and a short note in `docs/eval/voice-script.md`.

**S1. Mate reporting.**
- `UciParser` exposes `mateIn`, and `StockfishAnalyzer` supports multi-PV with movetime.
- Tests: `UciParserTest` for mate lines, and an analyzer test with a fake engine.

**S2. `POST /engine/spar`.**
- Add `SparService` and `EngineController.spar`, following the spec 2.3 contract.
- Add `engine.spar.movetime-ms` (300) and a per-IP limit of 60 per minute.
- Tests: `SparControllerTest` with fixed FENs (mate-in-one allowed, hanging queen, quiet equal move, illegal move),
  plus a cache-hit test.

**S3. `sparFacts`.**
- A pure function in `frontend/src/chess/facts.ts` that returns the consequence and the spoken pieces, and
  `explanation()` in `frontend/src/chess/sparExplain.ts`.
- Tests: one per consequence row, boundaries at ±150 cp, and an explanation snapshot for each consequence.

**S4. Mode machine.**
- `frontend/src/coach/mode.ts` defines the modes drill | explore | free and the events that move between them.
- Tests: allowed and forbidden transitions; drill never turns into explore from LLM text alone.

**S5. Function changes.**
- In `functions.ts`: `try_move` uses spar in explore/free, plays both plies, and sets no `pending` line.
- New functions: `undo_move`, `explore_position`, `load_position` and `best_move`, with definitions in
  `FUNCTION_DEFS`.
- Tests: in `functions.test.ts`, the Rf6 → Qh4# case gives `mate_against`; undo and branch; try_move refused in drill.

**S5a. Moves skip the slow path.**
- Typed and dragged moves already reach code before the model (0.8 s). Spoken moves go to the agent first.
- On a final user transcript that parses to exactly one legal move (the existing move parser), start the spar
  request at once, in parallel with the model choosing `try_move`/`play_move`, so the engine result is ready when the
  call arrives. Ambiguous or unparsed phrases are unchanged.
- Measure a stronger version behind the gate: play the move and narrate from the transcript, and answer the model's
  later call as already handled. Keep it only if it never double-speaks or double-plays in the eval sessions.
- Drill rules are unchanged: no spoilers, attempts still go through `play_move`.
- Tests: a parsed transcript starts one spar request; the later call reuses it; an ambiguous phrase starts none; a
  drill transcript never reveals the answer.

**S5b. Prompt and functions per mode.**
- `settings.ts` gets `coreRules()` plus `modeRules(mode)`, and `functionsFor(mode)`: drill, explore and free each
  get only the functions they can use. This keeps the list small as phase 2 grows it from 17 to 21.
- On a mode change, `useCoach.ts` sends one `UpdateThink` (it replaces provider, prompt and functions), only when no
  turn is in flight.
- Tests: each mode's function list; every function the eval script expects in a mode exists in that mode's list;
  `UpdateThink` is never sent mid-turn; the existing pinned prompt phrases still pass.

**S6. Sparring prompt block.**
- `modeRules("explore" | "free")`: one proposed move, one reply, then wait; use `explanation`; at most one follow-up
  question.
- Tests: settings snapshot.

**S7. UI.**
- Arrows: solid for the player, dashed for the reply. The threatened square is ringed.
- A move strip of chips with consequence tags.
- A mode label; an "Analysis board" step in the rail; "Spar from here" on grid positions and drills; a FEN/PGN paste
  field.
- Follow `DESIGN.md`.
- Tests: component tests in `frontend/src/ui/*.test.tsx`; screenshots at 1440 and 390 to `.impeccable/review/`.

**S8. Text-mode fallback.**
- Without an agent connection, the app still plays both plies and shows `explanation` in the panel.
- Tests: hook test with no socket.

**S9. Load check and latency.**
- `scripts/bench_spar.py` writes `results/spar_latency.json`.
- `scripts/stress_backend_memory.py` with spar traffic must stay under Render limits.

**S10. Eval script v2 and comparison.**
- Add sparring turns to `docs/eval/voice-script.json` (version `script-v2`): what-ifs, "take that back", loading a
  position, "what should I have played?". Add `expect` entries for each request whose function never depends on
  state (`undo_move`, `load_position`, `best_move`, `try_move`).
- Show the cost first, then run gpt-4o-mini × 2 after S0, S5a and S5b. Re-run claude-haiku-4-5 × 2 only if the
  per-mode function lists might fix its missed calls.
- Update the README latency row from `results/voice_latency.json`.

**S11. Speech-to-text on spoken moves (optional, cost shown first).**
- About 40 recorded move phrases ("knight to f3", "e4", "rook takes e5", "castle kingside") run through nova-3 with
  and without the app's keyterms.
- Metric: the share of phrases that parse to the intended legal move.
- `scripts/stt_moves.py` → `results/stt_moves.json`, plus a README row.

**Done:** the scripted harness and a live voice run handle the spec's Rf6 example end to end, the gate passes on
`script-v2`, the README feature section and latency row are updated, and all suites are green.

---

## Phase 3: Front door and faster first analysis (`feat/front-door`)

**F1. Timing baseline.**
- `scripts/time_first_analysis.py` breaks a fresh analysis into queue, Lichess fetch, engine and scoring times.
- Output: `results/first_analysis.json` (baseline).

**F2. Landing redesign.**
- The sparring headline and demo board use the free-board path with a prepared position and work in text mode.
- "Use your own games" leads into the username field.
- Tests: landing component tests and screenshots.

**F3. Profile early.**
- The profile header renders from Lichess data before the engine finishes.
- Backend: `ProfileService` gets a lightweight path.
- Tests: an API test for the partial profile, and a frontend state test.

**F4. Batched analysis.**
- Analyze the 10 most recent games first; a provisional report flag goes in the analysis status. Then continue to 40.
- Tests: `AnalysisServiceTest` for batch ordering and the provisional flag.

**F5. Spar while you wait.**
- The Analyzing screen links to the free board.

**F6. Skip engine work.**
- Skip cached positions and opening book plies.
- Tests: `AnalysisServiceTest` for the skip rules; re-measure into `results/first_analysis.json`.

**Done:** first-analysis p50 is reported before and after, and the README is updated.

---

## Phase 4: Saved progress (`feat/progress`)

**P1.** Add migration `V5__progress.sql` (spec 4.1). Tests: migration test with Testcontainers.

**P2.** Write `pattern_snapshot` when a run reaches DONE. Tests: `ReportServiceTest`.

**P3.** Add `POST /players/{u}/attempts` and `GET /players/{u}/progress`, both rate-limited.
Tests: controller tests and the limiter.

**P4.** Frontend: record attempts on solve, reveal or timeout; add a Progress plate on the profile; Choose focus
marks solved positions and offers new ones first. Tests: hook and component tests.

**P5.** Footer privacy note; progress labeled "on this site".

**Done:** progress persists across sessions for a username, and all suites are green.

---

## Phase 5: Lichess login (`feat/lichess-login`)

**A1.** Migration `V6__users.sql`: `app_user` table and `drill_attempt.user_id`.

**A2.** OAuth PKCE flow:
- endpoints `/auth/lichess/start`, `/auth/lichess/callback`, `/auth/logout` and `/me`;
- a signed session cookie, using `SESSION_SECRET` from Render env;
- the Lichess token is discarded after reading the identity.

Tests:
- happy path against a mock Lichess;
- forged state, replayed code, expired cookie, and wrong origin.

**A3.** Vercel rewrite for `/auth`. `render.yaml` gets the env var placeholder with no value.

**A4.** Frontend: Sign in with Lichess button, a "My games" shortcut, a per-user analysis quota, and private
progress. Tests: auth state hook and components.

**A5.** Security review (`/security-review`), then the PR.

**Done:**
- login works on the deployed site;
- anonymous use is unchanged;
- signed-in progress is private;
- all suites are green.

---

## Order and parallelism

Phases run in order: 1 → 2 → 3 → 4 → 5.

Within phase 2, S0 runs first: its result decides how narrated functions respond, which S5 builds on. S1–S2
(backend) and S3–S4 (frontend logic) are independent and can run in parallel sessions. S5 and later need both. S11
is independent of everything else.

Within phase 3, F1 and F2 are independent.
