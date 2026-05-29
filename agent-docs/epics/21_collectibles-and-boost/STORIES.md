# E21 — Collectibles + Speed Boost

User ask (2026-05-29): random glowing orbs spawn on the track. Always
**2 alive at any time**, server-authoritative so all players see them
in the same spots. Driving over one detonates it into a sparkle +
smoke burst (generous but not GPU-frying) and gives the local player
a brief **+10 unit speed impulse** that decays back to natural max-speed
over ~5 seconds (exponential falloff — faster early, slower late). The
max-speed cap is **lifted** during the decay so the impulse survives;
it returns to normal as the boost naturally decays away.

## User-locked choices (2026-05-29)

| Decision | Value |
|---|---|
| Multiplayer | **Yes** — server-spawned, broadcast to all clients, same positions for everyone |
| Spawn location | Along centerline with random lateral offset; **not too close to the road edge** (best-effort for v1) |
| Active count | **Always exactly 2** alive at any time; pickup → immediate respawn elsewhere |
| Boost magnitude | **+10 units/sec** instantaneous velocity bump (decided after considering +30 too much, +20 still strong) |
| Boost decay | **5 seconds total**, exponential (`exp(-t/τ)`) so falloff is faster early, slower late |
| Max-speed cap during boost | **Lifted** — the overshoot survives until it decays naturally; no instant snap-back |
| Collectible visual | **Glowing orb** — designer picks colour + look, user vetoes if wrong |
| Sound | **None for v1** |
| Layer | Open question; default v1 = layer 0 only (road), revisit if user wants bridges |

## Stories

### 21.1 Data model + deterministic spawn helper

**Goal:** pure unit-testable spawn logic. Given a seed + centerline data,
returns a world XY on the road with a safe lateral offset. Multiplayer
later piggybacks on this by broadcasting seeds.

ACs:
- [x] `Collectible` interface: `{ id: string; seed: number; x: number; y: number; layer: number }` (v1: layer always 0) — `src/collectibles/spawn.ts`
- [x] Pure function `spawnCollectible(seed, centerline) → { x, y, layer }` in a new module (`src/collectibles/spawn.ts`)
  - `centerline` = `{ samples: {x,y}[]; widthSeries: number[]; halfWidth: number }` (typed as `CenterlineForSpawn`)
  - Uses `mulberry32(seed)` re-implemented locally (matching the particle system's family) so same seed = same XY
- [x] Picks a random sample index, then a lateral offset within `±(localHalfWidth - SAFETY_MARGIN)` along the centerline normal (derived from neighbouring samples)
- [x] `Track.getCenterlineForSpawn()` added — returns the private centerline data shaped for the spawn helper
- [x] 7 Jest tests cover: same seed = same xy; different seeds = different xy; lateral within road; x within span; layer == 0; single-sample returns sample unmoved; empty centerline returns origin

### 21.2 Client-local collectible list + render the glowing orb

**Goal:** client-only MVP — locally maintain 2 collectibles, render
them as glowing orbs. No network yet; just see them on screen.

ACs:
- [x] New `CollectibleController` (`src/collectibles/CollectibleController.ts`) owns `Collectible[]`, always exactly `maxAlive` (default 2)
- [x] Initial seeds via `Math.random()` injected via `rng` constructor option (tests use deterministic seqRng)
- [x] Orb rendered each frame via `WorldRenderer.drawCollectibleOrb`: warm radial-gradient core (sun yellow) + soft halo, gentle ~1Hz pulse on core radius + alpha
- [x] Drawn inside the per-layer parallax transform, AFTER trails (so it sits on top of trail wash) and before the next layer's surface (a bridge above can cover it)
- [x] No frame-to-frame jitter — orb XY is computed at bake (spawn) time and never moves; only the pulse modulates the visual
- [x] Works under bright/dim day-cycle (no shadow-or-atmosphere-specific code paths touched)
- [x] 9 Jest tests on the controller cover: starts empty; spawns maxAlive on setCenterline; custom maxAlive; unique ids; pickup removes + respawns (invariant); pickup returns false on missing id; null centerline clears; empty centerline stays empty; ids never repeat

### 21.3 Pickup detection + particle burst

**Goal:** drive over an orb, the orb disappears, sparkle+smoke burst at
that spot, a fresh orb spawns elsewhere. Still single-player; no
network arbitration yet.

ACs:
- [x] Per-frame circle-collision check via `CollectibleController.findPickupAt(x, y, 25)` in `Game.simStep` after the local car's physics update — pure read, returns null or the hit
- [x] On hit: `controller.pickup(id)` removes the orb and spawns a replacement (uses the same spawn invariant from 21.2)
- [x] One-shot burst via new `ParticleSystem.spawnPickupBurst(x, y)` — bypasses the score-based StageRegistry (this is event-driven, not player-state-driven). Sparks: 40-60, 90-230 speed, 400-750ms TTL, golden warm (h=40-55, s=100, b=72-90). Smoke: 15-25, slight upward bias, 1200-1700ms TTL, soft warm (h=38, s=28, b=82)
- [x] Pool cap respected — `getInactiveParticle()` returns null when full, the burst just truncates (no overflow, no GC spike)
- [x] List invariant — pickup() removes + spawns replacement in one call, list length unchanged
- [x] 3 new findPickupAt tests added (12 total controller tests): hit at orb XY, miss far away, radius boundary 24px-inside vs 26px-outside

### 21.4 Local speed boost: +10 impulse with exponential decay

**Goal:** the picking player gets an instant velocity bump of +10
units/sec along current heading. Max-speed cap is lifted during the
boost so the overshoot survives. Velocity decays back to the natural
cap via exponential decay over ~5s.

ACs:
- [x] On pickup, Car velocity gets +10 added along its CURRENT velocity direction (uses `car.angle` as fallback if speed < 0.01)
- [N/A] `boostOvershootMs` field — not needed. Car physics has no explicit max-speed cap (Car.update); top speed emerges from engine force balancing drag. An impulse above equilibrium naturally decays via the linear+quadratic drag terms, matching the "fast early, slow late" 5s falloff exactly.
- [N/A] Lifting / resuming a cap — see above; no cap exists.
- [N/A] Per-tick exp decay math — drag does it.
- [x] Stacking — pure-function impulse adds to current velocity unconditionally, so consecutive pickups add another +10 each on top of whatever the velocity currently is
- [x] Boost state is purely local. No protocol change; remote players see normal `vx/vy` from CarState
- [x] 7 Jest tests on `applyBoostImpulse`: direction preservation, magnitude delta, stationary fallback to angle, near-zero fallback, stacking, default constant, no input mutation

### 21.5 Server-authoritative spawn + multiplayer sync

**Goal:** swap the local "always 2 alive" logic for a server-owned list.
All clients see the same orbs at the same positions because the server
broadcasts the seeds; each client computes XY locally with the shared
spawn helper from 21.1.

ACs:
- [x] Server holds an in-memory `Collectible[]` (always exactly 2, MAX_ALIVE constant). Seeded at startup with `newCollectible()`
- [x] Protobuf extensions (player.proto): added `CollectibleEntry`, `CollectibleBurst` message types + 5 new PlayerState fields (collectibles, collectiblePickupId, collectiblePickupX, collectiblePickupY, collectibleBursts). Each PlayerState broadcast carries the server's authoritative snapshot.
- [x] Server pickup handler: receives the broadcast (incl. pickupId + XY), if id is still in list removes + spawns replacement, queues a burst event with the picker-reported XY (server has no track data so the picker provides the XY). Re-broadcasts with new list + burst event attached.
- [x] `CollectibleController.applyServerSnapshot(items)` replaces the local list with the server's, preserving XY of items whose id matches (no jitter on resends) and computing XY from seed for newly-seen items.
- [x] Picker effects (burst + boost) fire immediately for zero-RTT feedback. List reconciliation waits for the next server snapshot (~30ms). Offline fallback: `controller.pickup(id)` runs locally if `net.connected` is false.
- [x] Burst replication: server attaches `collectibleBursts: [{x, y}]` to the post-pickup broadcast. NetworkController dispatches via `onCollectibleBursts` → `particleSystem.spawnPickupBurst(x, y)` on every client. Picker also rendered immediately; duplicate visual on the picker is harmless.
- [x] Boost stays local — no protocol change for the picker's overshoot. Remote players see normal vx/vy.
- [x] Backward-compat guard: empty/missing `collectibles` field is ignored (so an old server doesn't accidentally clear the local list).
- [x] 2 new applyServerSnapshot tests added (14 total controller tests): preserves known + adds new + removes absent; no-centerline case drops unknown locals.

## Out of scope (v1)

- Sound effects
- Different collectible types (just one orb for v1)
- Per-track spawn density tuning (always 2 for v1)
- Collectibles on bridges / layer > 0
- Boost UI / HUD indicator
- Anti-camp logic (preventing one player from sitting near a spawn point)
- Server-broadcast of boost state to other players (remote players see normal speed)

## Critical files

- `server.ts` — collectible list, spawn helper, pickup handler, broadcast
- `src/components/Playfield/Track.ts` — centerline sample access for spawn helper
- `src/net/NetworkController.ts` (or wherever protocol lives) — pickup message + collectible broadcast schema
- `src/components/Car/Car.ts` — boost state + velocity cap lifting
- `src/components/Player/Player.ts` — apply boost on pickup confirmation
- `src/particles/SparkConfig.ts` + `SmokeConfig.ts` — new burst stage
- `src/Game.ts` — wiring: collectible list state, per-frame pickup check, burst trigger
- `src/render/WorldRenderer.ts` — orb render pass (or new dedicated renderer)

## Verification

- 2 clients in the same room see the same 2 orbs at the same positions
- Picking up one orb causes both clients to see it disappear and a burst play at that spot
- A new orb appears elsewhere within 1 broadcast cycle
- Picking player feels a brief speed kick that fades over ~5s
- During boost, the speedometer (if any) reads above natural max for a moment
- No spark/smoke pool exhaustion even when two players chain-pickup
- `npm run build` + `npm run typecheck` + `npm test` (baseline) all pass
- Driving with no other players gives the same orb behaviour (server still owns the list)
