# Plan: Boss Battle (The Fog)

**Spec:** `docs/design/specs/2026-12-20-boss-battle-design.md`
**Rules:** tests first; stage files by path; no merge without the user's OK; show the cost before any paid voice run;
README numbers come from scripts in the repo.

This goes ahead of phase 2 (sparring) in `2026-12-03-sparring-and-product.md`. Its S0 finishes here as F0. The
other phase 2 tasks wait; the fight does not need them. S5a's "play from the transcript" is built here as F6.

## PR 1: typed turns work while voice is on (`feat/sparring`)

**F0. Fix the refused turns and close S0.**
- `useCoach.ts`: when a user `ConversationText` matches a message the app sent, call `pacing.current.userTurn()`
  before skipping it.
- Record `UserStartedSpeaking` in the recorder's timed events.
- Tests (`voiceBoard.test.tsx`): send a message, emit `UserStartedSpeaking`, the echo, then `start_drill` → it runs.
  A second board call in the same turn is still refused. A real spoken turn behaves as before.
- **Done in PR #17 (2026-12-28)**, except the rerun below, which moves to F8: F6 changes how spoken moves work, so
  numbers taken before it would soon be out of date.
- Then run the v2 script twice on gpt-4o-mini (about 5 minutes each, roughly $0.80 in total; confirm first). Pass: the
  gate passes and board functions are no longer refused.
- Update `results/voice_latency.json`, `results/voice_probe.json` and the README latency row. State in
  `docs/eval/voice-script.md` that earlier board turns mostly timed refusals.
- Commit `results/voice_sessions/s0-probe-v2/` as the evidence for the bug.

## PR 2: fight rules and data (`feat/boss-battle`, from main after PR 1)

**F1. More examples per pattern.**
- `ReportService.report(username, levels, examples)`, and `examples` on the controller: 1 to 10, default 3, 400 when
  invalid. `fetchReport` gets an optional argument.
- Tests: default is still 3; 5 returns 5 in win-drop order; 0, 11 and "x" return 400.

**F2. `fight/judge.ts`.**
- `judge({ before, after, uci, engineBest, recordedBest })` → `hit | scratch | counter | unknown`.
- Tests: exactly 5 and 10 points; the recorded best move is always a hit; mate for and against; `after` is scored for
  the opponent, so its sign flips; a missing evaluation gives `unknown`; and the mockup's position, where Qg4 hits,
  Qf5 scratches, and Rf6 and Rg6 are countered.

**F3. `fight/reasons.ts`, `bosses.ts`, `lines.ts`.**
- Tests: Qg4 → "guards the rook on e6"; Re7 → the hanging rook is safe on e7; a move that does neither gets the neutral
  line; "you played this in the real game" appears only for the recorded move; every move named in a line equals the
  one in the facts; checkmate is stated only on mate.

**F4. `fight/fight.ts` reducer.**
- Phases: `intro → replay → aiming → resolving → hit | scratch | countered → aiming … → won | lost | ended`.
- Tests: segments equal rounds for 1, 3 and 5; life lost only on counter; input ignored while resolving; reveal skips
  without damage; last life → lost; restart is clean; a late engine answer for an old round is dropped.

## PR 3: the screen (same branch or stacked)

**F5. Scene, sprites, screen.**
- Move the mockup's canvas code into `scene.ts` and `sprites.ts` with typed inputs: `{ dawn, hit, lunge, talking,
  dead }`. Self-host the font and its license.
- `Fight.tsx` on `react-chessboard` with `customPieces`; remember the Classic pieces choice.
- Entrance and blunder replay, as in the spec's "Opening". Tests: the replay ends on the original position; input during
  the entrance skips it; the better move never appears; a missing engine reply shows only the recorded move.
- Flow: add a `fight` step. Profile's main button becomes "Fight The Fog" when the top pattern has a boss, else
  "Drill this pattern" as today. Leaving returns to Profile.
- Tests: typed, clicked and dragged moves all reach one `attack()`; an illegal move changes nothing; every state has a
  text announcement; the canvas loop stops on unmount and when hidden.
- Check by eye at 1440×900, 1280×720 and 390×844, with reduced motion, and with Classic pieces. The final-blow ending
  has not been watched yet; check it here.

## PR 4: the voices

**F6. Spoken moves go through the game.**
- `useFight.ts` handles the final transcript before the model's call, as in the spec's "Moves by voice".
- Fight mode sends its own prompt and only the functions it needs through `UpdateThink`: `play_move`, `get_hint`,
  `reveal_answer`, `explain_line`. The full set returns on exit.
- Tests: transcript then model call → one move, one narration; model call first → same; an ambiguous phrase asks and
  plays nothing; a question reaches the model; speaking over the boss stops the boss.

**F7. Boss voice.**
- `agentSocket.updateSpeak(model)`; a queue that sends `UpdateSpeak`, waits for `SpeakUpdated` or 1 s, then injects.
- Tests: order of messages; no switch when the voice is unchanged; `Error` and timeout still speak the line;
  interrupting clears the queue.
- By ear: the boss really sounds different. If not, try the Flux voices before giving up on two voices.

**F8. Live check and demo.**
- Two recorded fight sessions (about 3 minutes each, roughly $0.45 in total; confirm first). Pass: no double play, no
  double speech, no chess claim that did not come from code. Save them to `results/voice_sessions/`.
- Rewrite `docs/demo-walkthrough.md` as the 60-second script: profile → entrance → the ghost
  replays Rf6 → "rook g6" runs into Qg8 checkmate → "queen g4" lands → final blow.
- Update `PRODUCT.md` and `DESIGN.md`, which still promise only the wallchart look and a traditional piece set.
- The user rehearses with a real microphone. That is the last gate.

**F9. Project run-down.**
- After the build, write `docs/project-rundown.md` for interview prep: system design with a diagram, design decisions
  and what was rejected, biggest challenges, and likely questions. Every number comes from a results file in the repo.

## Order

F0 first. F1–F4 are independent of each other. F5 needs F2–F4, F6 needs F5, F7 needs F6, then F8 and F9. If time runs short
before interviews, PRs 1–3 already make a complete typed fight, and F7 is the first thing to cut.

**After this:** the map and simplified Profile (own spec), then talking pieces.
