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
- [ ] In a room with `carPolicy: fixed:<car>`: every member's car is switched to `<car>` on
  join and on policy change; the car dropdown is locked with an explanatory tooltip; leaving
  the room restores the player's own choice.
- [ ] Countdown phase (E53) re-asserts the policy so nobody races the wrong car.
- [ ] Unit tests: join/change/leave transitions; probe drill: host sets fixed car, joiner's
  car visibly switches (rendered sprite/dimensions change asserted via diag).

### S55.2 — carType on lap records + leaderboard filter

**ACs:**
- [ ] `best_laps` rows gain `carType` (sqlite migration, existing rows → `'unknown'`); the
  save path sends it; `/leaderboard/:trackId` returns it and accepts `?car=<type>` filter.
- [ ] LeaderboardPanel shows the car per row (small label/icon) and a filter control
  (All / per car); "unknown" legacy rows visible under All only.
- [ ] Best-lap CACHE + ghost stay track-scoped (ghost vs other-car lap is fine — it's your own
  shadow); only the public leaderboard becomes car-aware. Documented in NOTES.
- [ ] Unit tests: migration, filtered query, save path round-trip.

### S55.3 — Race results & standings show car

**ACs:**
- [ ] E53 standings + results rows include the car driven; in `fixed` rooms the header shows
  the locked car instead (rows stay clean).
- [ ] Probe 35 extended: fixed-car race → both clients race the locked car and results show it.
- [ ] Full suite + jest at baseline.
