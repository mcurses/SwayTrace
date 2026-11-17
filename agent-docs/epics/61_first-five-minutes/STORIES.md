# E61 — The first five minutes

**Goal:** a stranger who opens the link can drive within seconds, knows the controls, has
something to aim for alone, and gets a plain message when multiplayer does not work.
Driving feel is not changed.

## Current state

From the 2026-11 review (`agent-docs/findings/review-2026-11.md`, "Breaks the first five minutes"):

- No controls are shown anywhere. Arrows steer, Space is the handbrake; the forum post promises WASD.
- The page title says "Prism Overdrive", the menu says "SwayTrace"; `<html lang="">`.
- Simulation and rendering stop whenever the socket is down (`src/runtime/GameLoopDriver.ts`,
  two `net.connected` gates): a freeze on every reconnect and no play without a server.
- Solo driving has no goal and no result.
- Failed joins, failed starts and an unreachable server are silent or mislabelled; hosting on a
  custom track publishes it without asking and fails silently when signed out.
- On a phone the steering control only appears after the first touch.

## Findings Reference

- `agent-docs/findings/review-2026-11.md`
- `src/input/Controls.ts`, `src/index.html`, `README.md`, `agent-docs/` forum post draft
- `src/runtime/GameLoopDriver.ts`, `src/net/NetworkController.ts`, `src/ui/` (menu, session panel, HUD)
- `src/net/RoomController.ts`, `src/net/SessionClient.ts`, `src/Game.ts` (room track follow, auto-publish)

## Non-Goals

- No change to physics constants, input mapping or boost behaviour (owner decisions: WASD,
  boost key, the four-arrows score cheat stay exactly as they are; the card shows today's keys).
- No audio, no computer opponents, no new game modes.

## Guard rail

Before the loop is touched (S61.3), a golden-path test pins the car's path for a scripted input
sequence, bit for bit. It must be green before and after every story.

## Stories

### S61.1 — Name, language and written controls match the game

**ACs:**
- [x] Page title is "SwayTrace" and the document language is `en`.
- [x] README and the forum post describe the controls the code actually has.

### S61.2 — First-run card with the real controls and a visible Menu button

**ACs:**
- [x] A first-time visitor sees a card with the controls for their device (keyboard or touch), generated from the real key bindings.
- [x] The card goes away on the first drive input or on dismiss and does not come back on reload; it can be reopened from the menu.
- [x] A Menu button is visible in play mode without knowing a key.

### S61.3 — The game keeps running without a server

**ACs:**
- [x] A golden-path test pins the car path for a scripted input sequence (guard rail) and stays green.
- [x] With no server reachable, the car can be driven, laps are timed and the ghost works.
- [x] Losing the connection mid-drive does not freeze the game; a clear "offline" indicator shows, and goes away when the connection is back.

### S61.4 — Solo play has a goal

**ACs:**
- [x] Before the first lap on a track, a short prompt says what to do (drive a lap; cross the start line).
- [x] Finishing a lap shows the lap time and the difference to the best lap.
- [x] A new best lap is celebrated visibly.

### S61.5 — Multiplayer says what happened

**ACs:**
- [x] Copying an invite confirms it, and shows the link to copy by hand when the clipboard is unavailable.
- [x] A failed join and a failed race start show the reason.
- [x] The track browser says "server unreachable" when it is, not "no tracks shared yet".
- [x] Hosting on a custom track asks before publishing it, and says so when publishing needs sign-in (no silent 401).

### S61.6 — Touch steering is visible before the first touch

**ACs:**
- [ ] On a touch device the steering control is drawn at rest before any touch.
