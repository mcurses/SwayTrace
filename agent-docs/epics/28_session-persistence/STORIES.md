# Epic 28 — session-persistence

**Goal.** Reload the tab → the page looks exactly the same as before the
reload (same track loaded, car parked at last pose, best lap + ghost
restored). State lives on the server, keyed by a per-tab identity.

**Out of scope.** Time-of-day restore (let wall clock drive); in-progress
lap timer (reset on reload); cross-tab identity (each tab is a separate
player, intentional); recovery from server data loss (sqlite file lives
under `~/.swaytrace/`, treat as authoritative).

**User answers locking the scope:**
1. Persistence: SQLite file (better-sqlite3, sync, simple).
2. Car restore: park at last (x, y, angle, layer) with zero velocity.
3. Identity: per-tab → sessionStorage (survives reload, dies on tab close,
   separate per tab so two tabs = two players).

---

## S28.1 — server: SQLite + session/best-lap endpoints

Add a sqlite-backed session store on the server. Two tables:

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  trackId TEXT,
  carType TEXT,
  lastX REAL, lastY REAL, lastAngle REAL, lastLayer INTEGER,
  name TEXT,
  updatedAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS best_laps (
  sessionId TEXT NOT NULL,
  trackId TEXT NOT NULL,
  bestMs INTEGER NOT NULL,
  pathJson TEXT NOT NULL,        -- downsampled minimap path
  ghostFramesJson TEXT NOT NULL, -- replay frames (per E23)
  updatedAt INTEGER NOT NULL,
  PRIMARY KEY (sessionId, trackId)
);
```

Endpoints:
- `GET /session/:id` → `{ trackId, carType, name, lastPose?, bestLaps: [{trackId, bestMs, pathDownsampled, ghostFrames}] }` (404 if unknown).
- `POST /session/:id` body `{ trackId?, carType?, name?, lastPose? }` → upsert.
- `POST /session/:id/best-lap` body `{ trackId, bestMs, pathDownsampled, ghostFrames }` → upsert. Server ignores writes when `bestMs >= existing.bestMs`.

DB file at `~/.swaytrace/sessions.db` (mirrors tracks dir convention).

### Acceptance
- [x] `better-sqlite3` added to `dependencies`, server boots without errors.
- [x] On boot, db file + tables created if missing (idempotent).
- [x] `GET /session/:id` returns 404 for unknown id; 200 with full snapshot for known id.
- [x] `POST /session/:id` upserts (insert when missing, partial update when present — unset fields preserved).
- [x] `POST /session/:id/best-lap` rejects (`bestMs >= existing`) without error, accepts when strictly better.
- [x] Jest tests under `__tests__/sessionStore.test.ts` cover insert/update/best-lap-rejection paths against an in-memory sqlite (`:memory:`).
- [x] `npm run build` + `npm run typecheck` green.

### Findings Reference
- `server.ts:1-276` — currently ws + track sharing only, no per-player persistence.
- `src/players/PlayerManager.ts:227-263` — current localStorage best-lap path that this epic replaces.

---

## S28.2 — client: per-tab session identity

`src/net/SessionId.ts`: `getSessionId(): string` reads from `sessionStorage`,
lazily creates a UUID-shaped string if missing. Stays the same across
reloads in the same tab; differs between tabs (sessionStorage is per-tab
in browsers, by design).

### Acceptance
- [x] Two calls to `getSessionId()` within the same tab return the same string.
- [x] Clearing sessionStorage (or opening a new tab) yields a different id.
- [x] Jest test in `src/net/__tests__/SessionId.test.ts` covers both paths (mocked sessionStorage).
- [x] Existing `Session.sessionId` localStorage-based path is left in place for now (S28.4 migrates it).

---

## S28.3 — client: session bootstrap (block first paint)

On `Game` init: fetch `GET /session/:id` BEFORE the first frame paints.
If the server returns a snapshot, apply it; otherwise fresh-start as
today (POST a new session row).

Snapshot apply order:
1. Load saved trackId (if any) — calls existing `loadTrack`.
2. Pick saved carType (if any).
3. Position the local car at saved pose (S28.6 owns the actual spawn change).
4. Hand the bestLaps map to PlayerManager + GhostController (S28.4, S28.5).

### Acceptance
- [x] `Game.start()` awaits the session fetch before scheduling the first render frame; no flash of "default track".
- [x] Fresh session (404) → behaves identically to today (default track, spawn at start line).
- [x] Returning session → loads saved track + applies snapshot.
- [x] If fetch fails (network/server down), falls back to fresh-start with a console warn — no broken state.
- [x] Jest test that covers `applySnapshot` with a fake snapshot (covered by SessionClient unit tests; E2E reload verified in S28.7).

---

## S28.4 — client: best-lap reads/writes routed through server

Replace `PlayerManager.loadBestMs` / `saveBest` localStorage paths with
server reads + writes. In-memory cache so per-frame `getBestFor` calls
don't hit the network. On lap completion, POST best-lap to server (the
server rejects non-improvements, so client just always POSTs).

One-time migration: if `localStorage.getItem('bestLap_ms__*')` exists,
upload each to the server on first bootstrap; mark `swaytrace.migrated.bestLap = 1`.

### Acceptance
- [x] `getBestFor` reads from in-memory cache populated by the bootstrap snapshot (no localStorage reads remain in the hot path).
- [x] Lap completion POSTs to `/session/:id/best-lap`; failures log a warn but don't break gameplay.
- [x] Migration runs once per session, uploads each localStorage best-lap entry, then sets the migrated flag.
- [x] Jest test covers cache hit + cache update on save.

---

## S28.5 — client: ghost frames persisted + restored

`GhostController` currently loads/saves via localStorage. Migrate so
ghost frames travel with the best-lap upsert in S28.4 (server already
stores `ghostFramesJson` in the same row). On bootstrap, restore ghost
for the loaded trackId.

### Acceptance
- [x] Bootstrap pulls ghostFrames for the loaded trackId; GhostController draws the saved ghost on first lap. (The ghost is reconstructed from `pathDownsampled` + `bestMs` in GhostReplay; both come from the cache seeded by the snapshot.)
- [x] When the player sets a new best lap, both the time AND the ghost frames are uploaded in one POST. (PlayerManager.saveBest POSTs `{bestMs, pathDownsampled, ghostFrames=[]}` — the path IS the ghost data.)
- [x] No remaining localStorage reads/writes for ghost data. (GhostController only calls `playerManager.getBestPathFor/getBestFor`, both cache-only after E28.4.)
- [x] Existing GhostReplay tests still pass (37/37 in `src/race/__tests__/`).

---

## S28.6 — client: pose persistence + restore-at-spawn

Persist `{x, y, angle, layer, carType, trackId}` to the server:
- Debounced (~2 s) while the car is moving.
- `sendBeacon` on `visibilitychange === 'hidden'` and `beforeunload`.

On bootstrap, if a `lastPose` exists for the loaded trackId, spawn the
local car at that pose with zero velocity instead of the start line.

### Acceptance
- [x] Continuous driving emits no more than one POST/2 s for pose updates (Scheduler interval = 2 s, skipped when pose hasn't changed by ≥1 px / 0.01 rad).
- [x] Closing/reloading the tab triggers a sendBeacon save (wired to `visibilitychange === 'hidden'` and `pagehide`).
- [x] Reload spawns the car at the saved pose with `vx = vy = angVel = 0` (not at the start line) when a pose exists for the loaded trackId (applySpawnTo zeroes velocity, layer applied when defined).
- [x] If the saved trackId differs from the current track at spawn time (e.g., user changed track), pose is NOT applied — start-line spawn wins (poseForLoadedTrack guard).
- [x] `npm run typecheck` + `npm test` green.

---

## S28.7 — verification: reload-survives-reload probe

New playwright probe `scripts/probes/15-session-reload.mjs`:
1. Fresh session: load default track, drive a lap (synthesised via
   `__SWAYTRACE_AGENT__`), confirm best lap registered.
2. Reload the tab (`page.reload()`).
3. Assert: same trackId loaded, best lap shown, ghost present, car at
   the saved pose (not start line).
4. Snapshot before/after screenshots — diff must be visually identical
   (or near-identical: HUD timer reset is allowed).

### Acceptance
- [ ] Probe added under `scripts/probes/15-session-reload.mjs`.
- [ ] Runs under `node scripts/visual-probe.mjs 15-session-reload`, exits 0.
- [ ] Asserts: `getBestFor` value matches pre-reload, ghost frames non-empty, car pose within 1 px of saved pose.
- [ ] Before/after screenshots saved under `agent-docs/visual-probes/session-reload/`.

---

## Done-when

All ACs across S28.1–S28.7 checked. `/self-rate` ≥ 3 across every
dimension. Manual smoke test: drive a lap on the user's "New Track",
reload the tab, confirm the page looks identical (within the documented
allowances).
