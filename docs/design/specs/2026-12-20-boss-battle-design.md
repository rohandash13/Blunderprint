# Boss Battle: The Fog

**Date:** 2026-12-20
**Status:** Look approved by the user (mockup). Entrance and blunder replay added 2026-12-25 at the user's request.
**Mockup:** `docs/design/mockups/boss-battle.html`
**Relates to:** `2026-12-03-sparring-and-product-design.md`. This moves ahead of its sparring and front-door phases.

## Why

A former Deepgram intern's advice on the project was to prioritize a demo with a wow factor: the same backend can land
very differently depending on what people see. Today the app is a report with a drill attached. The fight turns one
of the player's real weaknesses into a boss that is beaten by talking.

**Success:** in 60 seconds, without explanation, a viewer sees a spoken bad move punished, a spoken good move land a
hit, and understands that the boss is made of the player's own mistakes.

## Scope

**In:** one complete boss (The Fog, pattern `positional`), up to five rounds from the player's own games, voice and
typed play, sounds, win and loss, and a "Fight The Fog" button as the main action on Profile.

**Out, each with its own spec later:** the map and simplified Profile, more bosses, talking pieces, saved progress, a
free board. Existing drills stay as they are and are the fallback for patterns that have no boss.

## Opening

1. **Entrance**, once per fight, with the start button there from the first moment: fog rolls in, the eyes open, the name lands on screen, the boss
   speaks its first line. Any key, click or spoken word skips it.
2. **Blunder replay** at the start of each round: a translucent ghost piece plays the recorded mistake, then the boss's
   best reply, then the board returns to the position. In round 1 the boss says, for example, "Rook to f6. You played
   this in your real game. Queen to g8, check. Let's see if you've learned." Later rounds use a shorter line.

The replay shows why the old move failed and never shows the better move. The reply comes from the engine; if it isn't
ready, only the recorded move is shown. With reduced motion, the entrance is a still frame and the replay is two arrows.

## Rules of the fight

- **Rounds:** up to 5 positions of the pattern, ordered by win chance lost. Health has one segment per round, so a
  player with 3 positions fights a 3-segment boss. With none at the chosen levels, the button says so and offers to
  turn on another level.
- **Lives:** 3 for the whole fight.
- **Judging:** compare win chance for the player before and after the move (the app's existing curve,
  `1 / (1 + e^(-0.00368208 cp))`).

  | Outcome | Rule | Effect |
  |---|---|---|
  | Hit | engine's or the report's best move, or win chance drops by less than 5 points | boss loses a segment, next round |
  | Scratch | drops by 5 to less than 10 points | nothing lost, take it back |
  | Countered | drops by 10 points or more | the boss plays the reply, one life lost, take it back |
  | Illegal or unclear | the parser finds no single legal move | nothing moves, nothing lost; the coach asks which piece |

  The mockup used a fixed 100-centipawn rule, so a few borderline moves (Qe7 in the sample position) become scratches.
- **Engine unavailable:** the report's best move still counts as a hit. Any other move is taken back with "I can't
  check that one right now". No life is lost.
- **Hints:** the existing three-step ladder, free of charge. The answer is shown only when the player asks for it,
  after the hints or after losing. A revealed round is skipped without damage.
- **End:** no segments left, or every round played, ends the fight. The boss is defeated only when all segments are
  gone; otherwise the screen says how many positions remain. Losing all lives offers a new attempt.

## Who says what

Everything about chess comes from code. A live probe on 2026-12-20 is the reason: after a move result with no facts,
gpt-4o-mini invented "Rook h6, blocking your queen."

- **Boss lines** are written by us and filled with verified facts, for example "Queen to g8, check. You played this in
  the real game, too." That last sentence appears only if the move equals the recorded mistake.
- **Coach lines** on a hit give one checked reason: the move now guards a hanging piece, or it moves
  a hanging piece to safety, or it is the engine's first choice. If none applies: "That keeps your
  position together."
- **The model** only handles open questions ("why was that bad?"), using function results. It never plays or judges.

## Moves by voice

This follows the user's direction that legality belongs in game logic, not in the voice agent.

1. A final user transcript goes to the existing parser first.
2. If it matches exactly one legal move, the game plays it at once. The board and the attack animation cover the
   engine's thinking time.
3. If the phrase has a move in it but is ambiguous, the coach asks which piece. Nothing moves.
4. Anything else goes to the model as conversation.
5. When the model also calls `play_move` for the same turn, it gets `alreadyHandled` and stays silent. One spoken move
   is played once and narrated once.

Typed, clicked and dragged moves use the same path from step 2.

**Open, parked by the user:** always listening, or hold a key to talk. The fight ships with today's always-listening
behavior. Because all moves enter through one function, hold-to-talk can be added without touching the fight.

## Two voices

The coach keeps `aura-2-thalia-en`. The boss speaks with `aura-2-zeus-en`, which Deepgram describes as deep and
smooth. Before a line in the other voice the app sends `UpdateSpeak`, waits for `SpeakUpdated`, then injects the line.
The probe got `SpeakUpdated` in 0.1 s between two Aura voices. The change still has to be confirmed by ear. On an
error, or after 1 s, the line is spoken in the current voice.

With voice off, lines appear as text and nothing makes sound except effects, which have their own switch and are off
by default.

## A bug that blocks this

Typed turns are refused while voice is on. The app grants one board action when a message is sent, but Deepgram
answers `InjectUserMessage` with `UserStartedSpeaking` about 0.1 s later. The app treats that as an interruption and
cancels the grant. It then skips the echoed `ConversationText`, which would have restored it. The fix is to restore
the grant when the echo arrives. A live probe confirmed the event order. The board-turn latency numbers from phase 1
mostly timed refused calls, so they are rerun after the fix.

## Screen

As in the mockup: full-window pixel scene, board on the left, boss and dialogue on the right, stacked on phones.

- **Signature:** the scene is the health bar. Each hit thins the fog and brings dawn closer.
- **Board:** plain two-color squares, pixel pieces with normal chess silhouettes, and a remembered "Classic pieces"
  switch. It stays on `react-chessboard`, which already handles dragging and orientation.
- **Rendering:** the mockup's own canvas code, about 15 frames a second at low resolution, paused when the tab is
  hidden. No game engine and no new dependency. All art is drawn in code, so there are no licenses to track except
  the fonts (Pixelify Sans for the title, Jersey 10 for text; both OFL, self-hosted). PixelLab is considered again for later bosses, the map and portraits.
- **Short windows:** the boss's face stays visible at 1280×720. The mockup fails this today.
- **Accessibility:** everything works by keyboard and typing; results are announced as text; reduced motion removes
  shake, flashes and particles and steps the scene slowly.

The fight has its own look. The rest of the app keeps the wallchart until the map spec replaces it.

## Structure

| Unit | Job | Depends on |
|---|---|---|
| `frontend/src/fight/judge.ts` | win chance and outcome from two evaluations | nothing |
| `frontend/src/fight/reasons.ts` | one checked reason a good move works | chess.js |
| `frontend/src/fight/bosses.ts` | name, voice, line pools per pattern | nothing |
| `frontend/src/fight/lines.ts` | outcome + facts → who says what | `bosses`, `chess/facts` |
| `frontend/src/fight/fight.ts` | pure reducer: rounds, lives, segments, phase | nothing |
| `frontend/src/fight/useFight.ts` | runs a move through parse → engine → reducer → speech | the above, coach voice |
| `frontend/src/fight/scene.ts`, `sprites.ts`, `sound.ts` | canvas scene, pieces, effects | nothing |
| `frontend/src/ui/Fight.tsx`, `fight.css` | the screen | `useFight`, scene |

**Data:** the report returns at most 3 examples per pattern. `GET /players/{u}/report` gains `examples` (1 to 10,
default 3). Evaluations use the existing `/engine/analyze`: one for the round's position and one for the replay's
reply, both fetched ahead of the round, and one after the player's move. The sparring endpoint is not needed.

## Risks

- **Double play or double speech** when both code and the model react to one spoken move. Covered by a single entry
  point, tests, and two recorded sessions before release.
- **Misheard moves cost lives.** Only a phrase that parses to exactly one legal move is played. The demo rehearsal
  records how often a move is misheard; if it is a problem, hold-to-talk comes next.
- **Too few positions** for lighter players. Health scales down, and drills remain.
- **Taunts could sting.** Lines mock the move or the boss itself, never the player's ability.
