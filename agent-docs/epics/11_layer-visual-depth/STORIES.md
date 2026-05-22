# E11 — Layer Visual Depth

Sell the 2.5D layering visually. Bridges already cast a shadow (P016) and
geo-snapping promotes / demotes the car cleanly (P018/P019); now make the
hierarchy *feel* like altitude.

## Story 11.1 — Hide lower-layer road under bridges, reveal on approach

- [x] Track renders each layer to its own offscreen canvas (per-layer surfaces composable independently).
- [x] WorldRenderer composites layer surfaces in order; default alpha 1.0.
- [x] When the local player is on layer L and a higher-layer chunk's polygon is within ~10 car lengths of the car, that higher chunk's alpha smoothly ramps from 1.0 → ~0.35 so the lower road is visible underneath before the car enters the under-bridge area.
- [x] Alpha returns to 1.0 smoothly once the car is far enough from any higher chunk.
- [x] Spectator / replay (no local player) keeps the previous opaque-bridge look.

## Story 11.2 — Own-car ghost outline when occluded

- [ ] When the local player's car XY is inside a higher-layer chunk's polygon AND the player is on a lower layer, draw a translucent silhouette of the car on top of everything so it's never lost.
- [ ] Other players' cars do NOT get the ghost treatment (it's a local-orientation aid, not gameplay info).

## Story 11.3 — GTA1 sprite scale on higher layers

- [ ] Car render scales by `1 + layer * 0.1` (tunable) so cars on bridges look bigger / closer to the camera.
- [ ] Scaling applies to every car (local + remote), not just the local player.
- [ ] Drop shadow stays anchored to ground (doesn't scale with the car).

## Story 11.4 — Parallax (stretch — skip if it fights ramps)

- [ ] Lower-layer surfaces shift a few pixels relative to camera when the player is on a higher layer, giving a depth cue.
- [ ] Skip this story if the parallax shift makes ramp continuity look broken — bridge needs to visually line up with its ramps.
