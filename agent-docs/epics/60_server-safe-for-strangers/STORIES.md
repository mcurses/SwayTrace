# E60 — The server is safe for strangers

**Goal:** a bored visitor with curl can no longer take over a room, rewrite a leaderboard,
fill the disk or keep dead rooms alive. Play for honest visitors is unchanged; driving feel is
not touched (no client simulation code changes in this epic).

## Current state

From the 2026-11 review (`agent-docs/findings/review-2026-11.md`), all confirmed in
`server.ts` / `src/server/`:

- Session ids are published (rooms list, leaderboard, every position frame) and are the only
  credential: anyone can act as host, rename players, read ghosts, hijack room pushes.
- The room a frame goes to is whatever the frame says; an empty room id reaches everyone.
- Per-IP limits read the first `X-Forwarded-For` entry, which the client controls.
- The login link accepts any return site and sends the never-expiring token there.
- `/debug-log` takes 10 MB per request, unauthenticated, in production.
- Nobody is ever removed from a room for being gone; the 50-room cap fills and survives
  restarts.
- Lap finishes and best laps are accepted as sent; collectibles and the lap-finish queue are
  one global list for the whole server.

## Findings Reference

- `agent-docs/findings/review-2026-11.md` (sections "Open to anyone with curl", "Breaks
  multiplayer in normal use").
- E58 hardening (ws caps, REST budgets, backup script, `/healthz`), E52 push channel,
  E54 room persistence and host hand-over.

## Non-Goals

- Full server-authoritative simulation or lap validation by replay.
- Token expiry / refresh for account logins (noted as follow-up).
- Any change to physics, input or the client game loop.

## Stories

### S60.1 — Free fixes

**ACs:**
- [x] `/debug-log` exists only when enabled (`SWAYTRACE_DEBUG_LOG=1`, or any non-production
  run); when enabled the file stops growing at a byte cap and answers 507.
- [x] The login return site is limited to the server's own origin plus an explicit allowlist
  (dev origins outside production); anything else falls back to the own origin.
- [x] Per-IP limits use the right-most forwarded address, and only when the direct peer is a
  local proxy; otherwise the socket address.
- [x] A failing provider exchange in a login callback redirects with `authError`, never an
  unhandled rejection.
- [x] Track files are written to a temp file and renamed.
- [x] Repeating server errors are logged at most a few times per minute per kind.

### S60.2 — A secret key per session

**ACs:**
- [ ] `POST /session/:id/claim` issues a random key once per session id (only its hash is
  stored); a second claim without the key is refused.
- [ ] Every session read/write and every room call (create, join, leave, settings, track,
  race start/abort) is refused with 401 without the right key for the session it names.
- [ ] The client claims its key before its first server call, keeps it per tab next to the
  session id, and sends it on every call (header; body field for the unload beacon).
- [ ] One test per authorisation rule: missing key and wrong key are refused on every
  mutating call.

### S60.3 — The socket has one identity; rooms are checked on the server

**ACs:**
- [ ] A socket without a valid session id + key is closed (1008).
- [ ] The sender id of every frame and lap finish is the socket's session, whatever the frame
  says.
- [ ] A frame reaches a room only if the socket's session is a member of it; otherwise it
  stays private. No frame reaches every socket any more.
- [ ] Two-client probe (34) and the journey probe (39) still pass.

### S60.4 — Rooms follow presence

**ACs:**
- [ ] A member without a live socket for longer than the grace period leaves the room
  (same path as leaving by hand: member-left, host hand-over, room closed when empty).
- [ ] A member who reconnects within the grace period keeps the seat.
- [ ] Rooms restored from `rooms.db` whose members never come back expire the same way.
- [ ] A client that comes back after it was removed rejoins its room if it still exists.

### S60.5 — Minimal lap checks, per-room pickups

**ACs:**
- [ ] Lap finishes are announced only inside the sender's room (or to the sender alone).
- [ ] A lap below the track's lower bound is not announced, not counted in a race and not
  stored as a best lap.
- [ ] Collectibles and pickup bursts are per room.

### S60.6 — Ops basics and proof

**ACs:**
- [ ] In production the server refuses to start without `SWAYTRACE_AUTH_SECRET`.
- [ ] The backup takes a consistent sqlite copy (`.backup`), not a tar of live WAL files.
- [ ] Logs rotate (documented pm2-logrotate setup in `DEPLOY.md`).
- [ ] The bot load test (`scripts/loadtest/bots.mjs`) runs against the new rules.
