# E21 — Notes from source-code reading

## Architecture findings

### Server is a stateless relay (server.ts)
- WS server just decodes PlayerState protobuf, stamps `tServerMs` + `seq`, broadcasts to all clients.
- **No game-state authority** on the server. No track knowledge during gameplay.
- One global "room" — every connected client sees every other player.
- Track sharing is a separate REST API (POST/GET `/tracks/:id`) — bundles stored as JSON files in `~/.swaytrace/tracks/`. Server can read these on demand but doesn't track "active track per room".
- Spark bursts already replicate via `PlayerState.bursts` — established pattern for "an event happened at world XY, all clients see the effect".

### Protocol (player.proto)
- `PlayerState { id, name, score, car, stamps, tMs, tServerMs, seq, bursts }`.
- `SparkBurst { x, y, dirAngle, slip, count, ttlMs, stageId, seed, tMs }` — note `stageId` + `seed`, so bursts are deterministic per stage config.
- For E21 we'll add a new top-level WS message type (or extend PlayerState).

### Track centerline access (Track.ts)
- `centerlineSamples: { x, y }[]`, `centerlineWidthSeries: number[]`, `centerlineHalfWidth: number` are PRIVATE.
- Used internally by E17 (road grain). For spawn placement we need a public accessor that returns samples + per-sample half-width.
- Centerline is set via `Track.setCenterlineAnnotations(samples, annotations)` from the chunker.

### Particle system (post-P061+P063)
- Pool cap 1200, per-player cap 100. Pickup bursts must stay well under to avoid choking spark/smoke draws.
- New stages defined in `SparkConfig.ts` + `SmokeConfig.ts`. The `stageId` is the indirection key.
- Particle bursts emit via the existing `SparkEmitter` → `PlayerState.bursts` pathway, so the pickup burst can ride the same replication.

## Multiplayer plan — deterministic seed approach

The server can't know the track centerline at runtime (it's stateless). Two options:

**A. Server stores active track centerline per room** — needs a room concept, heavy refactor.

**B. Deterministic client-side spawn from server-broadcast seed** ✅ chosen for v1:
- Server owns `Collectible { id, seed }[]` (always 2).
- Server broadcasts `{ collectibles: [{id, seed}, {id, seed}] }` on connect + on every change.
- Every client computes the world XY by running the same deterministic function: `spawnXY(seed, track.centerline) → { x, y }`. Same seed + same track = same position for everyone.
- Pickup: client sends `{ pickup: collectibleId }`. Server removes by id, generates new id + seed, broadcasts updated list.
- Race: if two clients pick simultaneously, server first-write-wins; the loser's pickup message is dropped (id no longer in list).

Pros: no server-side track data needed; pickup arbitration stays server-authoritative; positions are guaranteed consistent across clients.

Cons: every client needs the same track loaded; if a client is on a different track, the seed→XY mapping diverges (but the existing game already assumes everyone is on the same track per room).

## Story restructure — shippable per story

Original draft had server work spread across stories. Restructured for incremental shippability:

1. **21.1 — Data model + deterministic spawn helper** (pure unit-testable function). No render, no server yet.
2. **21.2 — Client-local collectible list + render the glowing orb**. Single-player MVP visible.
3. **21.3 — Pickup detection + particle burst**. Drive over orb → burst plays.
4. **21.4 — Speed boost physics + exponential decay**. Pickup triggers +10 / 5s decay / cap lifted.
5. **21.5 — Server-authoritative spawn list + multiplayer sync**. The bigger network story; depends on 21.1-21.4 already working locally.

Per story shippable means: at the end of every story, the game still works AND has more functionality than the previous story.

## Out-of-scope reminders
- v1 = layer 0 only.
- v1 = no UI / HUD for boost.
- v1 = no boost networking — remote players see your normal velocity (not your overshoot).
- v1 = no sound.
