# E19 — Simple, low-fi but physically-plausible shadows

User ask (2026-05-24, translated): "Realistic shadows would be cool —
the whole visual style of the game is somehow realistic but built
from super simple things. The simplest way to make a shadow that
belongs in this world. A simple shadow system where the light source
can theoretically move. Also for the car. High prio is that it
needs very little performance and looks low-fidelity but somehow
physically accurate. I don't have a clear idea of the technical
implications."

## Recommended technical sketch (refine in `/epic-start`)

A single global directional light vector `L = (lx, ly, lz)` that the
user can rotate. Shadows are simple offset+blur copies of the silhouette
of each shadow-caster, projected onto the road plane.

- **Cars**: project the car sprite as a darkened, slightly stretched
  copy offset by `L.xy * height` and softened with a small blur. Cheap
  to render per frame.
- **Mountains**: render their stack of rings a second time, each
  ring offset by `L.xy * (peakLayer - ringLayer) * heightScale`, with
  multiplicative darkening into the road / lower layers. Long
  per-ring shadows ⇒ "mountain casts shadow" without raycasting.
- **Decorations** (E10): same offset+darken, single pass.

The "physically accurate" feel comes from consistent direction across
all casters — the user moves one slider (light angle) and *everything*
shifts together.

## Draft stories (refine in `/epic-start`)

- 19.1 — Global light vector in EditorState + settings UI (angle +
  elevation sliders). Persisted in TrackBundle so per-track lighting
  is possible.
- 19.2 — Car shadow: offset+blur silhouette under the player's
  sprite. Per-frame, cheap. Read light vector from current track.
- 19.3 — Mountain shadows: project each terrain ring with a layer-
  dependent offset; multiplicative darken so they fall onto the road
  visibly without dimming the world.
- 19.4 — Decoration shadows: same primitive applied to placed sprites.
- 19.5 — Performance gate: total shadow render time stays under 2 ms
  per frame on the dev box; measured via the existing perfFrame
  liveDebug telemetry.

## Out of scope

- Real-time soft shadows / shadow mapping (overkill for 2.5D + the
  low-fi goal).
- Self-shadowing (a mountain casting a shadow on itself — too costly
  for the visual gain).
- Dynamic per-frame light animation (day/night cycle) — light
  direction is settable but static during a session.

## Findings reference

- `src/render/WorldRenderer.ts` — shadow passes hook in alongside the
  existing layer composite.
- `src/components/Player/Player.ts` — car sprite render is where the
  car shadow attaches.
- `src/editor/EditorState.ts` — light vector lives next to
  `deepBackground` as another track-scoped scene parameter.
- `src/components/Playfield/Track.ts` — terrain ring render (currently
  in WorldRenderer per E15) needs the shadow pre-pass.
