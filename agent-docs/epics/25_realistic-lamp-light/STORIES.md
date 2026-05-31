# E25 — Realistic point-light system v2

User feedback after E24 ship (2026-05-31):

> Der Lampenschein geht einfach neben der Straße weiter, obwohl da nur
> Space Background ist. Das ist kein realistisches Licht. Außerdem
> sollen die Lampen am Straßenrand stehen, nicht im Center. Brücken
> müssen berücksichtigt werden: Lampe auf Layer 0 muss UNTER der
> Layer 1 sein. Und das Auto sollte einen Realtime-Schatten werfen.

Four problems all about "real" lighting behaviour vs. the current
"radial gradient stamped on the map" approach. Promoted to its own
epic — too coupled to ship as four independent patches.

## Locked design choices

| Decision | Value |
|---|---|
| Light clipping | Clip the per-layer lit-canvas drawImage to the road shape via `ctx.clip(roadPath)`. Background pixels stay untouched. |
| Lamp placement | Move from centerline-halfWidth offset to **actual road-edge** offset by walking the centerline's normal until the nearest ribbon polygon edge. Falls back to a generous fixed offset if the ribbon isn't installed. |
| Lamp z-order (bridge case) | Lamps + their lit canvas render INSIDE compositeTrack's per-layer iteration (just like trails do), not as a one-shot pass after all layers. Higher layers' road surfaces then naturally cover lower-layer lamps when the player is on the bridge. |
| Car shadow | Per-frame runtime pass: project the car's body silhouette through each visible lamp's 3D position onto the receiver plane, draw the projected polygon with `destination-out` against the lit canvas mid-frame. Implemented as a small `PointLightGL.drawDynamicShadow` method (skip the static-bake path for this). |
| Bake scope | Stays as in E24: static bake of lamp halos + bridge occluders. Car shadow is a runtime add-on, layered on top of the baked canvas. |
| Fallback | WebGL2 unavailable → static bake no-op (E24 already handles), runtime car shadow no-op. Game plays without dynamic lighting; lamps are just sprites. |

## Stories

### 25.1 Mask lit canvas to road surface AT BAKE TIME

**Goal:** lit canvas already arrives masked to the road shape so the
runtime composite costs nothing extra. Off-road pixels are zeroed
during the bake.

ACs:
- [x] After `PointLightGL.bake()` returns the freshly-allocated 2D canvas, `Track.maskBakedToRoad` runs a `destination-in` pass against the receiver layer's road Path2D built from the chunker's polygons. Off-road pixels go to alpha 0.
- [x] Path is built ad-hoc per layer inside the mask (cheap enough — runs once per bake, not per frame). Caching deferred until perf data says otherwise.
- [x] Runtime composite stays as the existing `drawImage` with screen blend — no `ctx.clip` per frame needed.
- [ ] Verified: at night, only road pixels light up; surrounding void stays unchanged. _(awaiting user drive-test)_

### 25.2 Lamps at the actual road edge (use checkpoints)

**Goal:** the lamp's screen position visibly sits on the kerb. The
road edge is already known — every `Checkpoint` has `.a` (inner ring
intersection) and `.b` (outer ring intersection), so just use those.

ACs:
- [x] `placeLampsAlongCenterline` accepts an optional `checkpoints` array on `LampCenterline`. When present, for each lamp's arc position, the placer finds the nearest checkpoint by midpoint distance and uses `checkpoint.a` / `checkpoint.b` as the lamp position (alternating sides).
- [x] Radius with checkpoints: `roadW × radiusFactor`, where `roadW = |a - b|` (true road width). Without checkpoints: legacy `localHalf × radiusFactor` plus `MIN_RADIUS` floor.
- [x] Track plumbs `this.checkpoints` into the placer in `rebuildStreetLamps`, and `computeCheckpoints` / `setCheckpoints` re-trigger the rebuild so the placer always has the latest data.
- [ ] Visual: drive past lamps — every lamp sits on the kerb, never inside the road or in the void. _(awaiting user drive-test)_
- [x] No test churn — existing placer tests don't pass checkpoints; they exercise the fallback path. 6/6 still green.

### 25.3 Lamps render per-layer (bridge z-order)

**Goal:** a lamp at layer 0 visually disappears behind a layer-1
bridge that crosses over it; its light still lands on layer 0
correctly (just no longer pokes through the bridge from below).

ACs:
- [x] New `drawStreetLampsAtLayer` + `drawStreetLampShadowsAtLayer` helpers that filter by `lamp.layer === L` and rely on the ctx already carrying that layer's parallax transform (no per-lamp `setTransform` dance).
- [x] Both helpers called inside `compositeTrack`'s per-layer loop after the road surface + lighting overlay. The post-loop calls in `drawFrame` are removed.
- [x] Lit canvas already drawn per-layer (E24) and now masked to road (E25.1).
- [ ] Verified: bridge-layer lamps visible from on top, underpass lamps visible from under, no leakage between layers. _(awaiting user drive-test)_

### 25.4 Car shadow as runtime point-light occluder (pure Canvas2D)

**Goal:** while the player drives, the car silhouette projects a real
shadow under it for each visible lamp. Pure Canvas2D — no new GL
infrastructure, runs identically on every browser.

ACs:
- [x] `WorldRenderer.applyCarShadowToLitCanvas` allocates a scratch canvas (reused), copies the static lit canvas, then per-frame cuts car-shadow polygons via `destination-out` for each lamp on the receiver layer within shadow range of the car. Returns the modified scratch (or the static lit canvas unchanged when nothing to shadow).
- [x] Replaced the raw `drawImage(litCanvas)` in `compositeTrack` with `drawImage(applyCarShadowToLitCanvas(...))` so the per-layer composite gets the shadow-cut canvas.
- [x] Per lamp: project all 4 car corners via the existing pure `projectShadowVertex` from `PointLightGL`; assemble as a closed quad on the scratch canvas in canvas-local coords (scaled by `scratch.size / mapSize`).
- [x] Range cull: skip lamps whose 2D distance to the car exceeds their radius — typical case is ≤ 2 lamps actually in range at any moment.
- [x] Car height vs receiver = 8 world units; lamps higher than that project shadows. When `lampZ ≤ carZ`, skip (degenerate).
- [x] Falls back gracefully: returns the input lit canvas unchanged when no car / no lamps / car on a different layer. When WebGL2 is unavailable the lit canvas itself is null and the composite short-circuits.
- [ ] Visual: park the car near a lamp; rotate the car; the shadow rotates with it; multiple lamps produce multiple shadow fans. _(awaiting user drive-test)_

## Out of scope (v2)

- Other players' cars as shadow casters (only local player for v1; multiplayer projection adds complexity).
- Vertical occlusion (lamp on a tall pole, partial occlusion based on caster height).
- Coloured spill onto non-road decorations (mountains, palm trees).
- Per-lamp colour/intensity authoring UI in the editor.

## Critical files

- `src/components/Playfield/Track.ts` — story 25.1 (road Path2D cache + getter), 25.2 (`getRoadEdgeAt` helper)
- `src/decor/streetLamps.ts` — story 25.2 (consume `getRoadEdgeAt`)
- `src/render/WorldRenderer.ts` — story 25.1 (clip in compositeTrack), 25.3 (move lamp render into per-layer loop), 25.4 (per-frame car shadow plumbing)
- `src/render/PointLightGL.ts` — story 25.4 (new `drawDynamicShadow` method)
- `src/Game.ts` — story 25.4 (pass car corners + visible lamps to renderer)

## Verification

- Night drive: lights illuminate the road and nothing else (no glow on the background void).
- Lamps visibly stand on the kerb, not in the middle of the road.
- Bridge case: drive on top → only top-layer lamps visible. Drive under → only underpass lamps visible.
- Park under a lamp, rotate the car — the car's shadow rotates accordingly.
- `npm run build`, typecheck, tests all pass; baseline 3 unchanged.

## Time estimate

- 25.1 (clip): ~20 min
- 25.2 (road-edge placement): ~40 min (needs the polyline-intersect helper)
- 25.3 (z-order move): ~20 min
- 25.4 (car shadow): ~60-90 min (new runtime GL pass)

Total: 2-3 h MVP. Polish (e.g. tweaking shadow strength, multi-player car shadows) extra.
