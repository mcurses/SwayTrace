# E55 — Car policy & fair leaderboards

**Goal:** racing is fair despite the 2.33× engine-force spread between cars: rooms can lock
everyone to one car (host setting from E54), and every lap record carries the car it was driven
with so leaderboards stop comparing apples to oranges.

## Current state

- `dist/assets/cars.json`: `default` engineForce 0.15, `speedy` 0.25, `hoonivan`/`hoonicat`
  0.35 — hoonivan/hoonicat are 2.33× the default.
- Best laps are keyed per track only (`PlayerManager.bestLapCache: Map<trackId, BestLapEntry>`;
  server `best_laps` table) — `carType` is NOT recorded anywhere in lap data.
- `carType` IS already on the wire per snapshot (E29) and in the session record.
- Room `carPolicy` field lands in E54.1; this epic enforces it.

## Findings Reference

- `src/components/Car/CarData.ts`, `dist/assets/cars.json`.
- `src/server/sessionStore.ts` (`best_laps` schema), `/leaderboard/:trackId` endpoint.
- `src/players/PlayerManager.ts` best-lap save path; `src/ui/components/LeaderboardPanel.tsx`.

## Non-Goals

- Rebalancing the cars' stats (decided 2026-07-04: policy over balance).
- Server-side physics validation of lap plausibility (E04 territory).

## Stories

### S55.1 — Enforce room car policy

**ACs:**
- [x] Fixed policy switches every member's car on join AND on policy change (summary pushes
  land ≤1.5 s); car select disabled with 'Room rule: everyone drives X' tooltip; leaving or
  relaxing to 'any' restores the remembered own pick (Game.applyCarPolicy, honest-client
  model consistent with the relayed authority design).
- [x] Countdown re-asserts the policy before the respawn (onPhaseChange).
- [x] carPolicy helper unit tests (parse + resolution); probe 36 U5 asserts the joiner's car
  switches to hoonivan and restores to their pick (session.carType via getLocalCarType —
  sprite/dimensions follow from CarData, same as any manual pick).

### S55.2 — carType on lap records + leaderboard filter

**ACs:**
- [x] `best_laps.carType` (default 'unknown'; PRAGMA-guarded ALTER TABLE migration tested
  against a real pre-E55 schema); save path records the driven car end-to-end;
  `/leaderboard/:trackId?car=` filter (≤40-char validation).
- [x] LeaderboardPanel: car label per row + a filter dropdown built from cars that actually
  have laps; 'unknown' legacy rows appear under All only.
- [x] Ghost/best-lap cache stays track-scoped (deliberate; documented in NOTES + code).
- [x] 4 store tests (store + filter + default + migration); jest 640 pass.

### S55.3 — Race results & standings show car

**ACs:**
- [x] Standings + results rows label the car in mixed rooms; fixed rooms show the locked car
  once in the header and keep rows clean (RaceHUD lockedCar prop from the room summary).
- [x] Probe 35 R3 extended: race lap entries carry a non-empty carType (data-level assert —
  robust against layout changes); probe 36 U5 covers the both-clients-switch drill. Both
  probes 5/5 twice.
- [x] jest 640 pass + 3 baseline; lint 0 errors; probes 35/36 green twice.
