# Sparring Coach, Voice Latency, and a Product Front Door

**Date:** 2026-12-03
**Status:** Draft for approval
**Product context:** `PRODUCT.md`. **Visual contract:** `.impeccable/surfaces/frontend-src-app-tsx.md` and `DESIGN.md`.
**Input:** feedback from a Deepgram engineer after watching the demo, plus the decisions recorded in section 9.

## Problem

The feedback, in short:

1. **Voice adds little over clicking.** The coach follows drill rules: one board move per request, and nothing
   happens until the player says "next". What the reviewer wanted is sparring: "let me move my rook to f6" →
   "then the queen mates in one, you aren't protecting your king" → "ok, what if king g6?" → and so on.
2. **Replies feel slow.** It's unclear whether the cause is the LLM, the hosting, or the prompt size.
3. **It doesn't yet feel like a product people would come back to.**
4. An in-game coach as a browser extension was suggested and is **out of scope**: it would assist live rated
   games, which breaks Lichess fair-play rules (section 8).

What the code does today (verified on `main` at `1e84898`):

- The voice "brain" is **gpt-4o-mini** (OpenAI, through Deepgram's Voice Agent), set in
  `frontend/src/voice/settings.ts`. Every turn sends a ~2,000-token instruction prompt, 17 function definitions,
  and up to 80 history messages.
- The browser talks to Deepgram directly. Vercel isn't involved in speech. Render is only involved when a turn
  calls the engine (`POST /engine/analyze`) or loads the profile or report.
- `try_move` already exists, but only from a drill or mistake position, and its result holds the reply back until a
  separate `next_move` request.
- `POST /engine/analyze` returns one best move, a score and a principal variation. Mate is folded into the score
  (`10000 - n`) and not reported separately.
- `LatencyReport` events from Deepgram are already parsed by `frontend/src/latency/recorder.ts`, and
  `ml/src/blunderprint_ml/voice_latency.py` turns saved sessions into p50/p95 numbers. No session has ever been
  saved, so no latency number exists.
- There are no accounts. Analysis is keyed by Lichess username. The schema has `game`, `analysis_run`, `move`,
  `eval_cache` and `eval_job` and nothing per player over time.

## Goals

1. **Sparring:** the player proposes moves by voice or text, and in the same turn the coach plays the opponent's
   best reply and names the main consequence. This works on drill and mistake positions and on a new free board.
2. **Measured latency:** per-turn latency is recorded and compared across think models. The prompt and history are
   trimmed. The model is chosen on numbers saved in `results/`, and only claims backed by a script go in the README.
3. **A front door:** the landing page leads with sparring and gets a visitor talking to the coach within 20
   seconds, even before any analysis.
4. **Faster first analysis:** less waiting between entering a username and seeing a useful screen.
5. **Saved progress:** drills done and habits over time, per Lichess username.
6. **Lichess login:** sign in with Lichess (OAuth, PKCE) so players analyze themselves and keep their history
   private.

**Non-goals:** any feature that runs during a live game; paid tiers; mobile apps; replacing Deepgram.

## Phasing

Each phase ships on its own branch and PR, in this order: **1 Latency → 2 Sparring → 3 Front door and faster
analysis → 4 Saved progress → 5 Lichess login.**

Why this order:
- The model choice affects how sparring feels, so latency comes first.
- Sparring is the feature the front door will lead with.
- Phases 4 and 5 change the database and add auth, so they are the riskiest and go last. Phase 5 builds on phase 4's
  tables.

---

## 1. Voice latency

### 1.1 Measure

- **Recording sessions:** in development builds, a `?latency=1` query flag records every `LatencyReport`
  (fields `stt_latency`, `ttt_latency`, `tts_latency`, `total_latency`), every function call with client-side start
  and end timestamps, and the think model. On Stop it downloads a session JSON. Production behavior is unchanged.
- **Wait the player hears:** client timestamps for `UserStartedSpeaking` → first agent audio chunk give the
  perceived wait. This includes function-call time, which `LatencyReport` does not separate out.
- **A fixed test script** (`docs/eval/voice-script.md`), about 30 turns, mixing turn types:
  - greeting and profile overview (`get_profile`);
  - a habit question (`get_report`);
  - drill moves (`play_move`, which calls the engine);
  - what-ifs (`try_move`);
  - hints, "why", and navigation.

  The same recorded audio clips are replayed through a virtual microphone so every model hears identical input.
- **Output:** sessions go to `results/voice_sessions/<model>-<n>.json`. `python -m blunderprint_ml.voice_latency`
  summarizes them into `results/voice_latency.json`, with p50/p95 per metric per model and the share of turns that
  hit the engine.
- **Engine side:** `/engine/analyze` logs its server time, cache hits included, so Render's share of each turn is
  known. A Render cold start (starter plan, which does not sleep) is checked once and recorded, not assumed.

### 1.2 Reduce

Every change is measured against the baseline on the same script.

- **Prompt:** split the 2,000-token prompt into a short core of rules that apply on every turn, plus mode blocks
  (drill, sparring, review). When the coach changes mode, the app sends an `UpdatePrompt` message. Target: the core
  stays under 700 tokens.
- **History:** keep the last 24 turns plus a one-line state note: current mode, position and pattern. Today it is 80
  messages.
- **Functions:** only send the functions the current mode can use. Each call is one round trip, so fewer and more
  targeted calls are faster.
- **Engine:** sparring needs one multi-PV call per proposed move (section 2.3). Use a fixed time budget instead of a
  depth limit (section 2.3), keep using `eval_cache`, and on the free board warm the cache for the current position
  while the player is speaking.
- **Talk while waiting:** when a function is slow (engine over ~600 ms), the app speaks a short filler such as
  "Let me look at that." through `InjectAgentMessage`. Use it sparingly; it is measured, not assumed to help.

### 1.3 Choose the model

Candidates, all supported as Deepgram think providers:
- **gpt-4o-mini**, the current baseline;
- **Claude Haiku**, the fastest Anthropic tier Deepgram offers when the run happens;
- **Gemini Flash**, the current fast Google tier.

Each candidate runs the script twice after the prompt and history cuts.

A model must pass a **correctness gate**: all of these, checked by a script over the session logs:
1. it never states a move, evaluation or threat that did not come from a function result;
2. it calls `play_move` or `try_move` for every move the player proposes;
3. it never chains board actions on its own.

Among models that pass, pick the lowest p50 perceived wait, and break ties with p95. The cost estimate is shown
before the runs; the user approved about 3 models × 2 sessions.

**Done when:** `results/voice_latency.json` exists, the README states before/after p50 and p95 for the chosen model,
and the default model in `settings.ts` matches the result.

### 1.4 Outcome (PR #14)

- **Model:** gpt-4o-mini stays (median wait 1.24 s, p95 1.68 s, gate passed). claude-haiku-4-5 was faster (0.80 s)
  but answered explicit requests without calling their functions; gemini-3.5-flash passed but was slower (1.60 s).
- **Prompt:** deduplicating it (about 1,530 → 990 tokens) did not change speed. The prompt split and per-mode
  functions from 1.2 move to phase 2, where the modes exist (section 2.9).
- **Filler:** dropped; client functions take about 0 ms, so nothing is slow enough to need it.
- **Where the time goes:** a function turn costs two model passes, about 0.65 s to choose the function and about
  0.6 s for the reply. Moves checked in code before the model take 0.8 s; app-narrated functions still take
  1.2–1.5 s. That gap is the main target for phase 2.
- **Gate addition:** the eval script's `expect` map lists requests whose function never depends on board state, and
  the gate fails a session that answers one without its function.

---

## 2. Sparring

### 2.1 Behavior

The player proposes a move ("rook to f6", "what if Rf6", typed `Rf6`, or dragging the piece). In one turn:

1. The app checks the move is legal and plays it on the board.
2. The engine gives the opponent's best reply and the threats after it.
3. The app plays the reply on the board with an arrow.
4. The coach says one or two sentences built from the returned facts. For example:
   - "Rook f6 leaves h7 open: the queen takes h7, and that's mate."
   - "Rook f6 is fine. Black answers with bishop e7, hitting your rook."
5. The coach waits for the next idea. "Take it back" undoes the pair, "go back" steps through it, and "what about
   king g6 instead?" branches from the earlier position.

This is the "move and threat" reply style chosen in section 9.

### 2.2 Modes and where sparring is available

| Mode | Entered from | Reply style |
|---|---|---|
| **Drill** (existing) | Choose focus → Drill | Unchanged. Wrong attempts reset the position; there are no spoilers until hints run out or the player asks. |
| **Explore** (existing `try_move`, upgraded) | After a drill is solved or revealed, or on any shown mistake position | Sparring replies. |
| **Free board** (new) | Pasted FEN or PGN, any position from the player's games (grid click), the landing demo, or the starting position | Sparring replies. Flip board, set side to move, and undo are available. |

Mode is explicit in app state and on screen (a small mode label next to the board). The LLM never decides that a
drill has become exploration. The app switches mode on clear events: drill solved, answer revealed, the player
pressing "Explore", or the player saying "let me try something else here", which the app maps to `explore_position`.

### 2.3 Engine: `POST /engine/spar`

A new endpoint, so `/engine/analyze` stays as it is for existing callers.

```
POST /engine/spar
{ "fen": "<position before the player's move>", "move": "<uci>" }

200 {
  "legal": true,
  "after":  { "fen": "...", "scoreCp": -320, "mateIn": null },          // after the player's move, side to move = opponent
  "reply":  { "uci": "d8h4", "san": "Qh4", "scoreCp": 9998, "mateIn": 1 },
  "alternatives": [ { "uci": "...", "san": "...", "scoreCp": -40, "mateIn": null } ],   // opponent multipv 2..3
  "playerBest": { "uci": "e1g1", "san": "O-O", "scoreCp": 35 },        // the player's best move in the original position
  "swingCp": -355                                                        // player's view: after minus best
}
```

- **Engine settings:** multi-PV 3 on the position after the player's move, plus one single-PV call on the original
  position (usually a cache hit). The time budget is 300 ms per call, configurable as
  `engine.spar.movetime-ms`. Mate is reported as `mateIn` (signed, from the side to move) instead of being folded
  into `scoreCp`.
- **Limits:** results are cached in `eval_cache` with `multipv` set. The endpoint shares the existing per-IP limiter
  and is capped at 60 calls per minute per IP.
- **Illegal or unknown moves** return `legal: false` and nothing else. The frontend's chess.js has already resolved
  the spoken move, so this is a second safety check.

### 2.4 Facts the coach may say

`frontend/src/chess/facts.ts` gains a pure function `sparFacts(before, playerMove, spar)` that returns:

- **Consequence:** one of the following, picked from the engine numbers; the LLM never picks it.

  | Consequence | Rule (`after.scoreCp` is from the player's side, so it is negated) |
  |---|---|
  | `mate_against` | the reply has `mateIn > 0` |
  | `mate_for` | the player's move gives mate, or the opponent's best is being mated |
  | `loses_material` | material after the reply drops by 2 or more and `swingCp <= -150` |
  | `wins_material` | material up after the forced reply, or `swingCp >= 150` versus the original |
  | `positional_drop` | `swingCp <= -150` without a material change |
  | `fine` | within 150 cp of the player's best |
  | `best` | equal to `playerBest` |

- `replySpoken`, `threatSpoken` (the square or piece the reply attacks, from the existing `attacks` and fork
  detection), `hangingAfter` (the player's undefended attacked pieces after the reply), and `betterSpoken` (the
  player's best move, shown only if the player asks).
- An `explanation` sentence assembled by the app from those facts, used for text mode and when the app narrates.
  For example: "That allows queen to h7, checkmate."

`appNarrated` stays as it is: the app speaks the verified sentence and the LLM adds at most one short follow-up
question ("What would you do about h7?"). Every sentence about the board comes from code, and the LLM chooses tone
and the follow-up.

### 2.5 Function changes

- **`try_move`:** in Explore and Free board it calls `/engine/spar` and plays both plies. It returns
  `{ facts, consequence, explanation, appNarrated: true }` and sets no `pending` line, so no `next_move` is needed.
  In Drill mode it is unavailable (drills use `play_move`).
- **`undo_move`** (new): takes back the last pair, or a single move if the player asks.
- **`explore_position`** (new): switches the current position into Explore mode.
- **`load_position`** (new, free board): `{ source: "fen" | "game", fen?, gameId?, ply? }`.
- **`best_move`** (new): returns `betterSpoken` only when the player asks "what should I have played?".
- **Prompt:** the sparring block replaces the "never chain next_move" rule for these modes. The rule is now: one
  proposed move, one reply, then wait.

### 2.6 Text mode

Sparring works without a microphone. Typed moves ("Rf6", "rook f6", "what if Rf6") and questions go through the
same function path. Without voice, the coach's replies render as text in the conversation panel, using the same
`explanation` and LLM follow-up. Today typed chat already reaches the agent when voice is off. If a reply needs the
agent but no agent is connected, the app still plays both moves and shows `explanation`, so sparring never depends on
the LLM for chess content.

### 2.7 UI

- **Board:**
  - The player's move gets a solid arrow and the reply a dashed arrow.
  - The threatened square is ringed, and stays ringed until the next move.
- **Move strip under the board:** shows the sparring branch (`Rf6 Qh4#`) as clickable chips.
  - Undo and branching rewrite the strip.
  - Each chip carries a short consequence tag (`mate`, `−3`, `fine`, `best`).
- **Free board entry:** an "Analysis board" step in the rail, a "Spar from here" button on every position in the
  grid and on drills, and a FEN/PGN paste field.
- **Design:** Club Wallchart, per `DESIGN.md`. New elements follow the existing plate and chip styles; no new visual
  language.

### 2.8 Tests

- **Backend:** `/engine/spar` contract tests with fixed FENs (mate-in-one allowed, a hanging queen, a quiet equal
  move, an illegal move) and mate reporting in `UciParser`.
- **Frontend:**
  - `sparFacts` consequence table, one test per row, plus boundaries at ±150 cp;
  - the mode machine: Drill → Explore only on the allowed events;
  - `try_move` never sets `pending` in Explore;
  - undo and branch strip;
  - text-mode fallback without an agent.
- **Conversation regression:** a scripted agent harness (the existing `functions.test.ts` style) checks that the
  Rf6 → Qh4# example yields consequence `mate_against` and an explanation that mentions mate.

---

### 2.9 Latency in sparring

Phase 1 showed the wait is the number of model passes, not prompt length. Sparring keeps the wait down with:
- **The second-pass probe:** check whether app-narrated results still wait for a silent second model pass, and if
  so change how narrated calls respond (plan S0).
- **Moves skip the slow path:** a spoken phrase that parses to exactly one legal move starts its engine request at
  once, in parallel with the model's decision. A stronger version that plays the move straight from the transcript
  ships only if it never double-plays or double-speaks (plan S5a).
- **Per-mode prompt and functions:** each mode sends only its own rules and functions through `UpdateThink`, so
  the list stays small as it grows from 17 to 21 (plan S5b).
- **Measured the same way:** eval script v2 adds sparring turns and expectations, and every change must keep the
  gate passing (plan S10).

Fine-tuning a custom think model is out of scope for now. It would not remove the second model pass, and
gpt-4o-mini already passes the gate. If more functions later make only slow models reliable, the passing sessions
become training data for a smaller model, scored by the same harness.

## 3. Front door and faster first analysis

### 3.1 Landing leads with sparring

- **Headline:** the landing headline is about talking through positions with a coach. The existing username field
  stays as the second action.
- **Demo board:** a compact board with a prepared position, a known blunder from a public game, and a "Try it: say
  or type a move" prompt.
  - Hitting the starter blunder triggers the mate-in-one explanation.
  - It runs before any analysis, uses the free-board path, and works in text mode without a microphone.
- After the first exchange: "Want this on your own games? Enter your Lichess username."
- **Copy:** a recruiter-friendly line on the page states that the chess claims come from Stockfish and the move
  model, and the AI only narrates them (from `PRODUCT.md`).

### 3.2 Faster first analysis

Measure first. The phase starts by timing a fresh analysis on Render: queue wait, Lichess fetch, engine positions,
scoring. The result goes to `results/first_analysis.json`. Then:

1. **Profile early:** the profile header (ratings, record, openings) comes straight from the Lichess API, so it shows
   as soon as the games are fetched, while engine analysis continues. The grid fills in as runs complete; the
   existing filling-wallchart behavior is reused.
2. **Analyze in batches:** analyze the 10 most recent games first and publish a provisional report, which is marked
   provisional in the UI. Then continue to `analysis.max-games` (40).
3. **Spar while you wait:** the free board offers "spar while you wait" during analysis, so the wait is usable.
4. **Fewer engine calls:** skip positions that are already in `eval_cache`, and skip book moves during the opening
   (the first N plies where the played move matches the engine's top-3 at a shallow depth). Only measured savings go
   in the README.

**Done when:** time-to-first-useful-screen p50 is reported before and after in `results/first_analysis.json`.

---

## 4. Saved progress (per Lichess username, no login)

### 4.1 Data

New migration `V5__progress.sql`:

```sql
create table drill_attempt (
  id bigserial primary key,
  username text not null,               -- lower-cased Lichess username
  example_key text not null,            -- game_id:ply of the drilled position
  pattern text not null,
  level text,                           -- slip | tricky | deep
  solved boolean not null,
  hints_used int not null default 0,
  attempts int not null default 1,
  timed_out boolean not null default false,
  created_at timestamptz not null default now()
);
create index drill_attempt_user on drill_attempt (username, created_at desc);

create table pattern_snapshot (          -- one row per pattern per completed analysis run
  run_id uuid not null references analysis_run(id),
  username text not null,
  pattern text not null,
  count int not null,
  rate_per_game numeric not null,
  primary key (run_id, pattern)
);
```

`pattern_snapshot` is written when a run reaches `DONE`, from the same aggregation the report already computes.

### 4.2 API and UI

- **Endpoints:**
  - `POST /players/{u}/attempts` records a finished drill, called by the frontend when a drill is solved, revealed or
    timed out;
  - `GET /players/{u}/progress` returns attempts by pattern, solve rate, and the `pattern_snapshot` series.
- **Profile:** a "Progress" plate shows per pattern: drills solved / tried, and the habit's rate per game across
  analysis runs (shown only when there are two or more runs, with dates).
- **Choose focus:** marks positions already solved, and offers new ones first.
- **Abuse:** writes are rate-limited per IP. Without login anyone can write attempts for any username, so this phase
  is honest about it: progress is labeled "on this site". Phase 5 attaches progress to verified accounts.
- **Privacy:** only what is already public on Lichess plus drill outcomes is stored. A note in the footer says so.

---

## 5. Lichess login

### 5.1 Flow

- **Sign-in:** OAuth 2.0 authorization code with PKCE against `https://lichess.org/oauth`. No client secret is
  needed, and no scopes are requested (identity only).
- **Backend endpoints:**
  - `GET /auth/lichess/start` creates the `state` and `code_verifier`, stores them in a short-lived signed cookie,
    and redirects to Lichess;
  - `GET /auth/lichess/callback` exchanges the code for a token, reads `GET /api/account` for the username, and
    discards the Lichess token (it is not needed after identity);
  - it then sets an HttpOnly, Secure, SameSite=Lax session cookie, signed with `SESSION_SECRET`, holding the user id
    and expiry (30 days);
  - `POST /auth/logout` clears the cookie;
  - `GET /me` returns `{ username }` or 401.
- **Vercel:** rewrites `/auth` to the API like the other routes, so the cookie is first-party on the Vercel origin.

### 5.2 What login changes

- **Your own analysis:** signed-in users get a "My games" shortcut and their own daily analysis quota, separate from
  the anonymous IP limit.
- **Private progress:** drill attempts made while signed in are tied to the verified username, and only that user can
  read them back. Anonymous progress for a username stays available as a public summary (counts only).
- **Data:** new table `app_user (id uuid, lichess_username text unique, created_at, last_seen_at)`, and
  `drill_attempt.user_id uuid null` (`V6__users.sql`).
- **Unchanged:** everything else still works without login.

### 5.3 Security

- **Login flow checks:** state check, PKCE S256, and a redirect URI allow-list from config.
- **Writes:** CSRF protection on state-changing `/auth` and `/players/*/attempts` routes via a SameSite cookie plus an
  `Origin` header check.
- **Secrets:** `SESSION_SECRET` goes in Render env only, never in `.env.example` values. Tests cover a forged state,
  a replayed code, an expired cookie, and a wrong origin.

---

## 6. Measurement and README rules

Every number added to the README comes from a script in the repo and a file in `results/`:

| Number | Script | File |
|---|---|---|
| Voice latency p50/p95 per model | `python -m blunderprint_ml.voice_latency results/voice_sessions` | `results/voice_latency.json` |
| Spar endpoint latency p50/p95 | `scripts/bench_spar.py` against a local backend | `results/spar_latency.json` |
| First analysis timing | `scripts/time_first_analysis.py` against the deployed API | `results/first_analysis.json` |
| Model correctness gate | `scripts/check_voice_sessions.py` | printed, and saved inside `voice_latency.json` |

## 7. Risks

- **Deepgram model availability changes.** The model list is read from Deepgram's docs at run time, and the spec
  names model tiers, not exact versions.
- **Trust in the threat explanations.** Mislabeling a quiet move as losing would hurt trust. The consequence
  thresholds are conservative (±150 cp, 2 points of material), and the explanation only names a threat the engine
  line actually shows.
- **Engine cost on Render's starter plan.** Sparring adds 1–2 engine calls per what-if. The 300 ms movetime, the
  cache, and the per-IP cap bound it. A load check with `scripts/stress_backend_memory.py` runs before shipping
  phase 2.
- **Prompt splitting can break existing behaviors.** The full frontend suite (226 tests) and the existing
  conversation reviews in `docs/design/reviews/` are re-run after the split.
- **Answering moves from the transcript can double up.** If the app plays a spoken move and the model also calls
  `try_move`, the move could be played or narrated twice. The later call reuses the first result, and the strong
  version ships only if the eval sessions show no double plays.
- **Login adds a security surface.** It is limited to identity only, and the Lichess token is never stored.

## 8. Out of scope: in-game extension

A browser extension that advises during live games would assist rated play, which Lichess's fair-play policy
forbids. It stays off the roadmap. A later, separate idea is an extension that activates only on Lichess puzzles,
studies and the analysis board, never on game pages. It is noted here and not planned.

## 9. Decisions (from the user, 2026-12-03)

| Question | Decision |
|---|---|
| Where sparring works | Drill and mistake positions (Explore) and a new free board |
| Reply style | Move + threat in one turn; drills keep their no-spoilers rules |
| Latency approach | Measure, then pick the model; trim prompt and history |
| Extension | Skip for now |
| Product priorities | Sparring as the front door, faster first analysis, saved progress, Lichess login (all four) |
| Model eval spending | Small runs on the project's Deepgram key, cost shown first |
| Text mode | Sparring works by voice and by typing |
