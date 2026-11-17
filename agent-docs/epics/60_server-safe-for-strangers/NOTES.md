# E60 — Notes

## Why

Max 2026-11-17: the goal is that strangers can play without much effort. The review found
that the server trusts every caller. This epic is stage 2 of the approved plan.

## Key design points

- **Session key.** The session id stays client-generated (works before the server answers)
  and stays public as a display id. The credential is a separate random key, issued on first
  claim (`POST /session/:id/claim`), stored as a sha256 hash in `sessions.keyHash`, kept by the
  client in sessionStorage next to the id. Trust on first use: the client claims before it
  opens its socket, so the id is not public before it is claimed. Rows written before this
  epic have no key and can be claimed once.
- **Transport of the key.** REST: header `x-session-key` (the unload beacon cannot set
  headers, so `POST /session/:id` also accepts `sessionKey` in the body). Socket:
  `?session=<id>&key=<key>` at connect. The key therefore appears in the proxy access log;
  accepted for a hobby server, noted in DEPLOY.md.
- **Socket identity.** The server binds the session to the socket at connect and overwrites
  `PlayerState.id` and lap-finish `playerId` with it. Room routing: the frame's room id counts
  only if the room exists and the session is a member; otherwise the socket's private room
  (its own session id).
- **Presence.** One rule: a room member with no live socket for longer than the grace period
  is removed through the ordinary leave path. A sweep over all rooms applies it, so it also
  covers members who joined over REST and never connected, and rooms restored after a restart.
- **Lap lower bound.** The server knows the centre line of shared tracks; lower bound =
  length / a generous top speed. Unknown tracks fall back to the global floor.
- Pure helpers live in `src/server/*.ts` with unit tests; `server.ts` only wires them.

## Deviations / follow-ups

(filled in during the epic)

## S60.2 as built (2026-11-17)

- `POST /session/:id/claim`: valid key presented -> `{ok}`; unclaimed id -> `{ok, key}`; otherwise 409.
  Only the sha256 of the key is stored (`sessions.keyHash`). A row from before keys existed can be
  claimed once by whoever comes first.
- `requireSession` guards session GET/POST, best-lap, room create/join/leave/settings/track and
  race start/abort. Key travels as `x-session-key`; the unload beacon puts it in the body.
- A claimed session with nothing saved still reads as 404, so a first visit looks as it did before.
- Client: `src/net/SessionKey.ts` confirms the key once per page load (shared by the REST client and
  the socket). On 409 it drops the stored id; the current page runs without a key until reload.
- Known limits: if the server's database is reset while a page is open, that page's calls get 401
  until it is reloaded. The socket does not yet check the key (S60.3).
- The two 401s the two-player probe logs are the anonymous track auto-publish (sign-in required),
  not session keys; that prompt is a Stage 3 item.
- Tests of the API use `src/server/testing/keyedFetch.ts`, which claims and sends keys like the client.

## S60.3 as built (2026-11-17)

- The socket URL carries `session` and `key`; anything else is closed with 1008 before the per-IP slot
  is taken. The client does not open a socket without a key (it asks again with the reconnect backoff).
- Frame sender id and lap-finish player id are the socket's session. The room is `resolveFrameRoom`
  (`src/server/frameRouting.ts`): the named room only for members, else the private session.
- Delivery: the sender's echo, plus room members whose own socket is in that room right now. The
  "empty room id reaches everyone" path is gone.
- A refused session id (409 on claim) now drops the stored id and reloads the page once.
- Still global until S60.5: the lap-finish and pickup queues ride on whichever frame goes out next.
- Verified: probes 16, 34, 39 pass; 16-bot load test p95 echo 5 ms.

## S60.4 as built (2026-11-17)

- `PresenceTracker` (`src/server/presence.ts`) is swept every 5 s over the members of all rooms; a
  session without a live socket for 45 s leaves through `leaveRoomAndNotify`, the same path as the
  leave call (member-left, host hand-over, room closed when empty, race machine cleanup).
  `SWAYTRACE_PRESENCE_GRACE_MS` / `SWAYTRACE_PRESENCE_SWEEP_MS` override both (tests use short values).
- Covers members who never opened a socket and rooms restored from `rooms.db`.
- Client: on every reconnect `RoomController.reclaimSeat()` joins again; if the room is gone or full it
  falls back to the private session, if the server is unreachable it keeps its state.
- Not changed: the gap in `RoomController.join/host` when the room read right after joining fails.

## S60.5 as built (2026-11-17)

- `RoomChannels` (`src/server/roomChannels.ts`): pickups, burst queue and lap-finish queue per room; a
  private session is its own channel. Channels of gone rooms and sessions are pruned in the presence sweep.
- `LapBounds` (`src/server/lapBounds.ts`): shortest believable lap per shared track = half the open
  polyline through the centre-path nodes, driven at 30 000 px/s; never below the 1 s floor; tracks without
  a server file (built-in, private) get the floor. Applied to socket lap finishes (so also to the room
  race) and to the best-lap call. Refused laps are counted in `hardeningStats.rejectedLaps`.
- Lap finishes are announced under the name the server holds for the session.
- **How much this protects (honest reading):** the cars are fast. Measured in the client simulation, the
  fastest car reaches 23 146 px/s boosted on a straight (about 28 000 in a drift), so the bound only rises
  above 1 s for centre lines longer than 60 000 px. On ordinary tracks it still stops only sub-second laps.
  A tighter bound would need either a per-track reference lap or the server replaying the ghost; both are
  the "full server authority" work the plan defers.

## S60.6 as built (2026-11-17)

- `resolveAuthSecret` (`src/server/authSecret.ts`): with `NODE_ENV=production` the server exits with code 1
  when `SWAYTRACE_AUTH_SECRET` is missing, blank or shorter than 32 characters. Tested against the real process.
- `scripts/deploy/backup.sh` copies each database with sqlite's online backup through
  `scripts/deploy/backup-db.js` (better-sqlite3 `backup()`, the mechanism behind the shell's `.backup`),
  switches the copy to a single plain file, runs an integrity check, then tars. Chosen over the `sqlite3`
  command because the host is not known to have it; node and the app's modules are always there.
- `agent-docs/DEPLOY.md`: pm2-logrotate setup, the session key in proxy access logs, the new env vars.
  Log rotation is documented, not installed: that is a step on the host.
- Not done: copying backups to another machine; expiry for account tokens.

## Final proof (2026-11-17)

jest 114 suites / 803 tests green, typecheck clean, lint 0 errors, build OK. Bot load test (16 bots, 8 s)
PASS with no rejected connections. Browser probes host-and-join (16), two clients (34) and the playtest
journey (39) pass.
