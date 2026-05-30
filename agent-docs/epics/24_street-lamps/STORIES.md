# E24 — Street lamps with point-light night shadows

User ask (2026-05-30): periodic street lamps along the track that
cast realistic point-light shadows at night. Specifically: a lamp on
a bridge must correctly illuminate the underpass *with the bridge
silhouette as an occluder* — proper point-light physics, not a flat
radial halo.

## Locked design choices

| Decision | Value |
|---|---|
| Pipeline | **WebGL2** (`src/render/PointLightGL.ts`, analogous to `RampTrailGL`). User picked this over pure-canvas-bake for future flexibility (moving casters later, e.g. player car as occluder). |
| Bake timing | **Bake-time** (lamps + bridge geometry are static; only `nightStrength` varies at runtime). |
| Perf gate | Measure bake time on first run per track. If ≤ 200 ms: auto-bake on track load. If > 200 ms: skip auto-bake, require dedicated editor button. The button always exists regardless, for manual rebake after edits. |
| Lamp placement | Auto-sample track centerline every 50 world units, alternating left/right of the road. Lamp's `aboveLayer = trackLayer + 1`. No persistence in the bundle for v1 — placement is derived on track-load. Story scope-out: hand-placed lamps in the editor (E24-followup). |
| Lamp geometry | Decoration-style sprite (post + bulb head), drawn via existing decoration render path. Day shadows come for free via the decoration shadow pipeline. |
| Receiver layers | All road layers strictly below the lamp's layer get a point-light bake from that lamp. Lamps on layer N illuminate layer 0..N-1 (under the bridge). The lamp's own layer N doesn't receive its own light (lamps don't light the bridge surface they're on — would self-overlap with sprite). |
| Occluders | Bridge-flagged chunk polygons at layers between lamp and receiver; mountain blobs at intermediate layers. Decorations skipped in v1 (sprite silhouette extraction is a separate problem). |
| Light model | Per lamp: point at `(Lx, Ly, lampLayer * HPL + bulbHeight)`. Cone with configurable falloff radius. Inverse-square attenuation. Warm white default colour. |
| Shadow projection | Point-projection through lamp position: for each occluder vertex (Vx, Vy, Vz) the shadow on receiver z=Rz lands at `lamp_xy + t * (caster_xy - lamp_xy)` where `t = (Hl - Rz) / (Hl - Vz)`. Standard projective shadow math. |
| Composite | Per receiver layer: `ctx.drawImage(litCanvas[layer], 0, 0)` with `globalCompositeOperation = 'screen'` and `globalAlpha = nightStrength`. Three drawcalls for three layers — negligible. |
| Night-strength | Derived from existing day-cycle: `nightStrength = clamp01(1 - shadowStrengthForTime(timeOfDay))` (or analogous — high at night, zero at noon). |
| Fallback | WebGL2 unavailable → bake returns null per layer → runtime composite is a no-op. Day shadows still render normally (decoration path doesn't need WebGL). |

## Stories

### 24.1 Lamp data model + auto-placer + sprite render

**Goal:** generate the lamp set from the current track's centerline,
expose it as a typed list, and draw the lamp visuals (post + bulb) as
the user drives past.

ACs:
- [x] New module `src/decor/streetLamps.ts` with `StreetLamp` interface + `placeLampsAlongCenterline(centerline, opts)` arc-length walker.
- [x] Lamps surfaced via `Track.getStreetLamps()` + auto-rebuilt in `setCenterlineAnnotations`. Plumbed through `DrawFrameArgs.streetLamps`.
- [x] Lamp visual: canvas-drawn post + bulb (no sprite asset needed — keeps things consistent with cars). Bulb interpolates dark-grey (day) → warm yellow (night) by `nightStrength`. Small additive glow at night.
- [x] Spacing constant `STREET_LAMP_SPACING = 240` world units, alternating sides, edge margin 8 + halfWidth offset.
- [x] 6 Jest tests on `placeLampsAlongCenterline`: spacing count, alternating sign, arc position, edge offset, per-segment layer pick, degenerate empty/single-sample.

### 24.2 Day shadows via decoration shadow pipeline

**Goal:** in daylight, each lamp casts a long thin shadow from the
sun like any other decoration. Zero new code in the shadow pipeline
itself — just register lamps as shadow-casting decorations.

ACs:
- [x] New `drawStreetLampShadows` in WorldRenderer — lamps aren't TrackDecorations (canvas-drawn, no sprite) so they get a dedicated tiny pass. Shears from post foot to projected bulb position using the same `(sin/-cos)/elevation` math as the decoration shadow path.
- [x] Shadow length includes `lamp.layer * HEIGHT_PER_LAYER + bulbHeight` so bridge-mounted lamps cast longer shadows than ground-level ones.
- [x] Fades out as `nightStrength` → 1, so the night halo (story 24.4) doesn't compound with a daytime shadow.
- [x] No new tests — visual verification covered with story 24.4's drive-test.

### 24.3 PointLightGL — WebGL2 bake pipeline

**Goal:** stand up `src/render/PointLightGL.ts`. Given a lamp + a
list of occluder polygons + a receiver-layer world-rect, output a 2D
canvas of the lit pixels on that receiver.

ACs:
- [x] New module `src/render/PointLightGL.ts` with `PointLight`, `OccluderPolygon`, `PointLight3D`, `projectShadowVertex` (exported pure helper), and `PointLightGL` class.
- [x] Pipeline per lamp: cull when `lamp.height ≤ receiverZ`; unit-quad sized to lamp's lit-cone rect; lamp fragment shader with `(1 - r²)²` falloff + colour; per-occluder shadow polygon (fan-triangulated, projected via `projectShadowVertex`) drawn with `DST_OUT` blend.
- [x] Lamps accumulate with ADDITIVE blend (`ONE / ONE`).
- [x] Self-disables when WebGL2 unavailable; constructor returns silently, `bake()` → null, `dispose()` no-throw.
- [x] 6 Jest tests covering: directly-above, asymmetric, t > 1 invariant, exact projection arithmetic, degenerate co-planar caster, no-GL fallback.

### 24.4 Track bake hook + perf gate + editor button + runtime composite

**Goal:** trigger the bake at the right time, gate it on measured
duration, expose an editor button, and render the result.

ACs:
- [ ] `Track.bakeLighting(force?: boolean)` method:
  - Loops every road layer, calls PointLightGL.bake() with the lamps + occluders relevant to that receiver.
  - Stores result in `lightingCanvases: Map<layer, HTMLCanvasElement>`.
  - Measures wall-clock; stores `lastLightingBakeMs`.
  - Persists `lastLightingBakeMs` per track to localStorage (`lighting_bake_ms__<trackName>`).
- [ ] Auto-bake on `Track.setTerrainFeatures` ONLY IF the cached `lighting_bake_ms` is ≤ 200 ms OR unknown (first-time risk). When unknown, run the bake but if it exceeds 200 ms set a "manual-only" flag and skip future auto-bakes.
- [ ] Editor button: "Rebake lighting" in the editor toolbar/panel. Triggers `track.bakeLighting(true)` regardless of the perf gate. Shows the resulting bake time as a tiny label after completion.
- [ ] WorldRenderer composite: per receiver layer, in the same transform as the road surface, `ctx.drawImage(track.getLightingCanvas(L), worldRectX, worldRectY)` with `globalCompositeOperation = 'screen'` and `globalAlpha = nightStrength`. Reset the composite op after.
- [ ] `nightStrength` plumbed from Game (derived from `shadowStrengthForTime(timeOfDay)`); 0 at noon, 1 at midnight, smooth across dawn/dusk.
- [ ] Runtime cost target: ≤ 0.2 ms per frame (three drawImage calls).
- [ ] Visual verification: drive a track with a bridge at night, see the lamps on the bridge casting visible warm light onto the road below with the bridge's shadow silhouette properly carved out.

## Out of scope (v1)

- Hand-placed lamps in the editor (auto-only for v1).
- Decoration sprites as occluders (only bridge chunks + mountain blobs project shadows).
- Moving casters (e.g. player car blocks lamp light) — would require runtime re-bake or runtime overlay pass.
- Per-lamp colour temperature variation.
- Light "fall-off" at the lamp bulb's own height (the lamp's own pole could shadow itself — skipped).
- Mood / colour tuning UI in editor (use sensible defaults; user can ask for tweaks later).

## Critical files

- `src/decor/streetLamps.ts` (new) — story 24.1
- `src/assets/decor/lamp.svg` (new) — story 24.1
- `src/render/DecorationRenderer.ts` — story 24.1 (extend to render lamps), 24.2 (shadows)
- `src/render/PointLightGL.ts` (new) — story 24.3
- `src/components/Playfield/Track.ts` — story 24.4 (bake hook + cached canvases)
- `src/render/WorldRenderer.ts` — story 24.4 (composite pass + nightStrength)
- `src/Game.ts` — story 24.4 (plumb nightStrength, wire the editor button trigger)
- `src/mode/EditorManager.ts` or React editor UI — story 24.4 (rebake button)

## Verification

- Day: drive past lamps, they cast normal sun shadows. Night: warm halos appear on the road, bridge silhouettes correctly visible on the underpass.
- Editor: click "Rebake lighting" → bake time label updates within reasonable wall-clock.
- Perf gate: track with too many lamps → auto-bake disabled, button required. Track with few lamps → auto-bake on load.
- `npm run typecheck`, `npm run build`, `npm test` all pass; baseline 3 unchanged.

## Time estimate

- MVP (24.1 + 24.3 + 24.4 runtime composite): 1.5–2 h.
- Polish (24.2 day shadows, lamp bulb day/night variant, editor button UX): another 30–60 min.
