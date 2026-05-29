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

### 21.1 Data model + server spawn invariant

**Goal:** server owns the canonical list of alive collectibles and keeps
exactly 2 alive at all times. Spawn picks a random centerline sample +
lateral offset; pickup removes one and spawns a replacement.

ACs:
- [ ] `Collectible` interface: `{ id, x, y, layer }` (start with layer=0)
- [ ] Server maintains an in-memory `Collectible[]` keyed by current track
- [ ] On track-bundle load, server seeds the list to 2 alive
- [ ] Server exposes a "pickup" message handler: removes the collectible by id and spawns a fresh one
- [ ] Spawn helper: pick a random centerline sample from the track centerline (via track bundle), apply random lateral offset within `±(roadWidth/2 - SAFETY_MARGIN)` so orbs never touch the wall
- [ ] Spawn helper rejects positions inside no-spawn zones if any are obvious (e.g., start/finish if relevant — best-effort)
- [ ] Server broadcasts the current list to clients on connect + on every change

### 21.2 Client receives collectibles + renders the glowing orb

**Goal:** clients receive the spawn list, render orbs at the given world coords.

ACs:
- [ ] Client subscribes to the collectibles broadcast
- [ ] `CollectibleRenderer` (or extension of an existing decor renderer) draws each as a glowing orb at world coords, scaled by parallax of its layer
- [ ] Orb look: radial gradient core + halo, gentle pulse animation (sine on radius/alpha, ~1Hz)
- [ ] Drawn AFTER the layer surface + ABOVE trails so it sits on the road visibly
- [ ] No visible jitter as the orb is fully world-positioned (no per-frame motion of its own besides the pulse)
- [ ] Renders correctly under day-cycle (works in both bright noon and dim atmosphere)

### 21.3 Pickup detection + multiplayer race resolution

**Goal:** when a local player's car drives over an orb, fire the pickup
message to the server. Server adjudicates (first-write-wins), broadcasts
the removal, and the visual disappears for everyone.

ACs:
- [ ] Per-frame circle-collision check between local car bbox and each orb (small fixed pickup radius, e.g. 25 world units, tuned to feel generous but not vacuum-cleaner)
- [ ] On hit, client sends `pickup` message with `collectibleId`
- [ ] Server removes the collectible if still present; otherwise drops the message (race with another player who picked up first)
- [ ] All clients see the orb disappear within one server-broadcast cycle
- [ ] No double-pickup: if two players hit on the same frame, only one gets the boost

### 21.4 Pickup VFX — sparkle + smoke burst

**Goal:** when a collectible is removed, every client renders a burst of
sparks + smoke at its position. Generous but not GPU-killing — respect
the particle pool cap (P061: 1200) so big multi-player chains don't
blow the budget.

ACs:
- [ ] New particle stage `pickupBurst` (or `collectibleBurst`) defined in `SparkConfig` + `SmokeConfig`
  - Sparks: ~40-60 per burst, fast outward radial speed, ~600ms TTL, bright warm colour matching the orb glow
  - Smoke: ~15-25 per burst, slower upward bias, ~1500ms TTL, soft colour
- [ ] Burst spawned from server broadcast (so all clients see it at the same spot, not just the picker)
- [ ] Burst position = orb's last known position
- [ ] Particle counts tuned so the burst feels celebratory but never pushes the active count past the existing pool cap
- [ ] Burst includes BOTH sparks and smoke (user explicitly asked for both)

### 21.5 Local speed boost: +10 unit impulse with exponential decay

**Goal:** the picking player gets an instant velocity bump of +10
units/sec along their current heading. Max-speed cap is lifted during
the boost. Velocity decays back to the natural cap via exponential
decay over ~5s.

ACs:
- [ ] Picking player's `Car` velocity gets +10 units added in the direction of current velocity (no direction change if stationary — degenerate case: skip the impulse or apply along car.angle)
- [ ] New `boostOvershootMs` field on Car (or similar) — starts at 5000ms when picked
- [ ] While `boostOvershootMs > 0`: physics max-speed cap is lifted (or set to `current_speed`, whichever is higher, so we never snap-cap downward)
- [ ] `boostOvershootMs` decreases by `dt` each physics step
- [ ] Decay: at the start of each physics step, if `speed > natural_max`, apply `speed *= exp(-dt/τ)` toward natural_max, with τ chosen so 5s ≈ 99% return to baseline (τ ≈ 1000ms gives `exp(-5) ≈ 0.7%` residual)
- [ ] Once `boostOvershootMs == 0` AND `speed <= natural_max`, cap returns to normal hard cap
- [ ] Pickup during an already-active boost STACKS (adds another +10, resets the 5s timer) — feels rewarding for chained pickups
- [ ] Boost state does NOT need to be networked for v1 — only the picker feels it; remote players see normal-speed remote car (they get their own boost if they pick)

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
