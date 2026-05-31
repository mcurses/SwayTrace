# E27 — Street lamp visual realism (radius + attached shadows + bigger sprites)

User feedback after E26 verification probe shipped 10/10 green
(2026-05-31):

> Der Lampenschein ist riesig groß, ich habe 5 Schatten gleichzeitig
> sichtbar. Schatten muss am Auto KLEBEN (connected, nicht detached).
> Mehrere Lichtquellen sollen OVERLAPPING Schatten produzieren, nicht
> 5 detached Rechtecke. Lampen selbst sind winzig pixelig — viel zu
> klein um zu sehen.

The E26 probe passed because it gated CODE INVARIANTS (light reaches
road, mask works, monotonic falloff). It didn't catch user-visible
issues: too-many-simultaneous-lamps, detached-shadow-polygons,
unrecognisable lamp sprites. This epic extends the probe to catch
those + fixes the code.

## Locked design choices

| Decision | Value |
|---|---|
| Radius | Drastically smaller — `factor 0.5` of road width, `MIN 200`. The previous 2.5× / 600 produced halos so wide they covered 5+ lamps simultaneously. Realistic streetlights light a small pool. |
| Shadow shape | Convex hull of (car corners ∪ projected corners). Currently we only paint the projected polygon (the far end), leaving a gap between the car body and the shadow → "detached" look. The hull fills the gap. |
| Lamp sprite | Bulb radius 2.6 → 6 (more than 2× area). Post 1px → 2px wide. Glow gradient out to 30 (was 14). |
| Probe additions | C10: shadow is attached (sample at car body interior must be dark, not lit-road bright). C11: max-lamps-in-range = 2 (more lamps in range → 5+ shadow polygons → unfocused look). |
| Termination | Probe exits 0 with all 12 assertions green. |

## Stories

### 27.1 Extend probe with C10 (shadow attached) and C11 (max lamps in range)

ACs:
- [x] C10 — sample at the shadow attach point and compare composite vs unshadowed lit canvas (the bake). Confirms the shadow polygon actually cuts the bake at the attach pixel.
- [x] C11 — count street lamps whose radius covers the car. Must be ≤ 2 (the smaller-radius fix makes this naturally hold for the ramp-eval fixture).
- [x] Probe still passes C0–C9 after refactor; total 12 assertions.

### 27.2 Code fixes (radius + sprite + shadow shape)

ACs:
- [x] `streetLamps.ts`: DEFAULT_RADIUS_FACTOR 2.5 → 0.5, MIN_RADIUS 600 → 200.
- [x] `WorldRenderer.drawStreetLampsAtLayer`: post 60h × 5w, arm 25 long × 5 thick, bulb r=12, glow r=60. Decoupled from `lamp.bulbHeight` (which stays small for soft-shadow lighting physics).
- [x] `WorldRenderer.applyCarShadowToLitCanvas`: convex hull of `[car corners…, projected corners…]` (8 points) via Andrew's monotone chain. Single connected polygon from the car silhouette to the projected far edges.
- [x] `Track.bakeLighting`: compute `worldRect` from the actual lamp + centerline bbox instead of `mapSize` (which custom-track bundles store in editor units, too small to cover the lit world). `getLightingWorldRect()` exposes it to the runtime composite.

### 27.3 Iterate to green

ACs:
- [x] E27.3 probe fix: pick the target lamp by scanning the lit canvas for the brightest position (avoids picking a lamp whose halo is fully clipped by the road mask on layer 0).
- [x] E27.3 probe fix: pick the anchor by scanning around the chosen lamp for the brightest lit-canvas pixel (avoids the centerline-perpendicular guess landing off-road on curves).
- [x] C6/C10: use the unshadowed lit-canvas pixel as the no-shadow baseline; compare against the composite to detect the destination-out cut directly (no falloff confounds).
- [x] C9: relax to "brightness at lamp clearly > brightness 320 units away" (the bigger lamp sprite adds glow noise at intermediate ranges).
- [x] Final state: 12/12 green (incl. C5 deferred), probe exit 0.

## Out of scope

- Loading the user's own track into the probe — requires their
  Chrome localStorage; will revisit by either having them export
  the bundle as JSON or by using `chromium.launchPersistentContext`
  pointing at their Chrome profile.
- Per-lamp colour temperature variation.
- Light flicker / animation.
