# Epic 31 — multiplayer sessions (rooms)

**Goal.** Real multiplayer rooms with host/join/browse. Default is a
"temp session" where you're alone — randos on the same trackId stay
invisible. Hosting flips your room public so others can join. The room
is party-style: the host can switch tracks and everyone follows.

## Locked design (from the user)

- (B) **Room is independent of track.** Host can change the current
  track and everyone in the room follows. Switching tracks doesn't
  destroy the room.
- (i) **Temp session is truly private.** Players in their own temp
  session don't see each other even when they share a trackId. Server
  enforces this (not just client filter).

## Out of scope

- Passwords / private-by-code (public + temp are enough for a v1; we
  can add unlisted-by-code later)
- Voice chat / text chat
- Spectator mode (a joiner today is a participant)
- Server-authoritative anti-cheat (separate epic; relays are still
  "client says" today)
- Cross-room race results / leaderboards (per-room leaderboards are a
  follow-up patch if needed)
- Multi-host (only one host per room; if host disconnects, the room
  closes)

## Wire model — `roomId` on `PlayerState`

Mirror the E29.1 `trackId` field. Every outbound `PlayerState` carries
the sender's current `roomId`. Server stamps it on receive (so the
sender can't lie) and filters its broadcast: only forward to clients
whose last-known `roomId` matches. Default `roomId = clientSessionId`
so each tab is its own private room.

---

## S31.1 — Server room registry + REST endpoints

In-memory `Map<roomId, RoomState>` on the server. A `RoomState` has
`{id, name, hostSessionId, currentTrackId, currentCarType, isPublic,
createdAt, participants: Set<sessionId>}`.

Endpoints:
- `POST /rooms` body `{name, hostSessionId, currentTrackId?}` →
  `{id}`. Server generates id; host's sessionId becomes the owner.
- `GET /rooms` returns public rooms with `{id, name, hostName,
  currentTrackId, participantCount, createdAt}` (sorted by recent first).
- `GET /rooms/:id` returns full details + the host's current track.
- `POST /rooms/:id/join` body `{sessionId}` adds the participant; 404
  if the room is gone.
- `POST /rooms/:id/leave` body `{sessionId}` removes; deletes the room
  if the host left.
- `POST /rooms/:id/track` body `{sessionId, trackId}` — host-only;
  updates `currentTrackId` so non-host clients can react.

P090-style caps: `name ≤ 60`, `participantCount ≤ 16`, total rooms ≤
50 (in-memory ceiling). Return 400 on overflow.

### Acceptance
- [ ] `src/server/roomStore.ts` module with `createRoom`, `listPublic`,
      `getRoom`, `joinRoom`, `leaveRoom`, `setTrack`.
- [ ] Jest tests covering create, join, leave, host-left-cleanup,
      participant cap.
- [ ] All five REST endpoints wired in `server.ts`.
- [ ] Returns 404 for unknown room ids.

---

## S31.2 — `roomId` on the wire + server-side broadcast filter

Proto: `PlayerState.roomId = 22`. Client sends its current roomId on
every netSend tick (mirror `trackId`/`carType` from E29). Server tracks
each WS connection's most recent `roomId` and filters the broadcast:
forward a stamped message only to clients with the same roomId.

A client whose roomId is its own sessionId still sends + receives —
the server just sees "nobody else has this roomId" and doesn't forward
to anyone, which makes temp sessions truly private.

### Acceptance
- [ ] `PlayerState.roomId` added to `src/assets/player.proto`.
- [ ] `NetworkController.setContext` extended to carry `roomId`.
- [ ] Server keeps `roomIdByWs: WeakMap<WebSocket, string>`; updates on
      each incoming message; broadcast loop filters by equality.
- [ ] Two clients in different rooms (or default temp sessions) never
      see each other in the integration probe.

---

## S31.3 — `SessionClient` room helpers

- `createRoom({ name }): Promise<{id} | null>`
- `listPublicRooms(): Promise<RoomSummary[]>`
- `joinRoom(roomId): Promise<{ok} | null>`
- `leaveRoom(roomId): Promise<void>`
- `setRoomTrack(roomId, trackId): Promise<void>` (host-only)

Each one POSTs/GETs the matching `/rooms/...` endpoint and reports
network failures as `null` (gameplay never blocks on these).

### Acceptance
- [ ] Helpers added with unit tests against a mocked fetch.

---

## S31.4 — `RoomController` on the client

Owns the current `roomId` (defaults to local sessionId), the
`isHost` flag, and the list of participants from the last GET. Game
calls `RoomController.currentRoomId` when telling
`NetworkController.setContext`, and listens on a `mp:roomTrackChanged`
event to call `loadTrack` when the host changes the track.

### Acceptance
- [ ] `RoomController` lazily fetches `/rooms/:id` on join + every 5 s
      while in a non-temp room.
- [ ] On detecting `currentTrackId` change for a non-host, calls
      `game.loadTrack(...)`.
- [ ] Host-leaves-room cleanup: when a non-host fetches and gets 404,
      it reverts to its own temp room.

---

## S31.5 — `SessionPanel` UI

New UI panel (top-left or replacing the existing right-corner chrome).
Shows current room label:
- `Session: temp` — default
- `Session: hosting "Cool Lobby" (3 players)` — when hosting
- `Session: in "Cool Lobby" (3 players) · host: Alice` — when a joiner

Menu actions:
- **Host** — text input for name + Public toggle → calls `createRoom`,
  flips `isHost = true`.
- **Browse public** — fetches `/rooms`, shows the list with name + host
  + player count + current track → clicking joins.
- **Join by id** — text input (advanced; supports unlisted rooms later).
- **Leave** — calls `leaveRoom`, reverts to temp.

When hosting: clicking "Change track" in the existing track manager
updates the room's `currentTrackId` via `setRoomTrack`.

### Acceptance
- [ ] `SessionPanel.tsx` mounted unconditionally (mirrors
      `BestLapDisplay`); current-room label visible.
- [ ] Host action creates a room, the badge updates immediately.
- [ ] Browse-public fetches and lists rooms; clicking one calls
      `joinRoom` and changes the badge.
- [ ] Leave action reverts to temp; badge shows "Session: temp".

---

## S31.6 — Probe `19-rooms.mjs`

Two-page Playwright probe:
1. Both pages boot in temp sessions; assert neither sees the other
   even though both are on the same fixture trackId.
2. Page 1 calls `createRoom`. Page 2 calls `joinRoom`. Both render a
   few frames; assert each sees the other.
3. Page 1 (host) calls `setRoomTrack` to a different fixture. Page 2
   asserts its trackId changed to follow.
4. Page 1 calls `leaveRoom`. Page 2 asserts it sees the host-left
   404 → reverts to its own temp session.

### Acceptance
- [ ] `scripts/probes/19-rooms.mjs` added.
- [ ] 4/4 assertions pass against a real server.

---

## Done-when

All 6 stories' ACs checked. `/self-rate` ≥ 3 across every dimension.
Manual smoke: open two tabs → both default to temp → host in tab 1 →
join from tab 2 → see each other → host switches track → both follow.
