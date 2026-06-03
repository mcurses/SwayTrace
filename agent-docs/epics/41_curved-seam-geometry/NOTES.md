# E41 — Notes

## Why this epic exists

E40 made chunks end at the ramp polygon's adjacent edge with literally
shared vertices — but ONLY on straight centerlines. The user pointed
out that curves break the invariant, and the analysis confirmed two
distinct errors compounding:

1. **Straight-line extrapolation puts the seam-edge XY off the
   centerline.** `samplePoint + tangent × seamDepth` is a straight
   line; on a curve, the actual arc-length seamDepth position is at
   a different XY. Displacement ≈ `seamDepth² × κ / 2`.
2. **Chunk and ramp use different normals at the (off-centerline)
   endpoint.** `buildSeamPolygon` uses normal(tangent_at_samplei) for
   v1/v2; the chunk's ribbon offset at the same XY uses
   normal(tangent from synthesized → next interior sample). On a
   curve those tangents differ by ~κ × seamDepth.

For wh00p (halfWidth=78, seamDepth=31): combined error ≈ 5-15 world
units at the ramp's road-edge corners. Visible on a probe-rendered
overlay if you zoom in.

## The fix in one sentence

Both the ramp polygon AND the chunk ribbon endpoint use the SAME
on-centerline arc-length-walked XY and the SAME centered-finite-
difference tangent at that XY. Shared-vertex invariant holds at any
curvature.

## Code facts confirmed pre-implementation

- `EditorPath.resampleWithParams` produces arc-length-uniform samples
  (line 54-63). The sample spacing `Δs = totalLength / numSamples` is
  constant.
- `generateOpenRibbon` (line 96+) uses centered-finite-difference
  tangent at each point: `tx = next.x - prev.x`. At endpoints, prev
  or next is clamped to the same point so the tangent degenerates to
  a backward / forward difference.
- `buildSeamPolygon` (line 209+) takes a single `point` and a single
  pair of `prev`/`next` to compute one tangent for both seam ends.
  Returns a rectangle.
- `RampRenderer.drawRampSurfaces` (line 105) guards `poly.length < 4`
  and indexes `poly[0..3]` directly. Will continue to work with a
  parallelogram.
- `RampTrailGL.drawWarpQuad` (line 222) asserts exactly 4 corners +
  4 UVs. Parallelogram still passes.
- `LayerTransitionController` (line 58) uses generic `pointInPolygon`.
  Polygon-shape agnostic.
- wh00p `defaultWidth = 156` → `halfWidth = 78` → `seamDepth = 31.2`.
- wh00p sample spacing: ~12 world units (depends on `resampleN`).

## Implementation sketch

### arcWalkFromSample

```ts
function arcWalkFromSample(
    samples: Sample[],
    fromIdx: number,
    deltaArc: number,
    sampleSpacing: number,
): { x: number; y: number; tangent: { tx: number; ty: number } } {
    const N = samples.length;
    const targetIdxFloat = fromIdx + deltaArc / sampleSpacing;
    const lowerF = Math.floor(targetIdxFloat);
    const frac = targetIdxFloat - lowerF;
    const loIdx = ((lowerF % N) + N) % N;
    const hiIdx = ((lowerF + 1) % N + N) % N;
    const lo = samples[loIdx];
    const hi = samples[hiIdx];
    const x = lo.x + (hi.x - lo.x) * frac;
    const y = lo.y + (hi.y - lo.y) * frac;
    // Centered finite difference tangent at the bracketing samples,
    // linearly interpolated.
    const tanLo = centerlineTangentAt(samples, loIdx);
    const tanHi = centerlineTangentAt(samples, hiIdx);
    const tx = tanLo.tx + (tanHi.tx - tanLo.tx) * frac;
    const ty = tanLo.ty + (tanHi.ty - tanLo.ty) * frac;
    const tLen = Math.hypot(tx, ty) || 1;
    return { x, y, tangent: { tx: tx / tLen, ty: ty / tLen } };
}
```

### buildSeamParallelogram

```ts
function buildSeamParallelogram(
    loXY: { x; y },
    loTan: { tx; ty },
    hiXY: { x; y },
    hiTan: { tx; ty },
    halfWidth: number,
): number[][] {
    const loNx = -loTan.ty, loNy = loTan.tx;
    const hiNx = -hiTan.ty, hiNy = hiTan.tx;
    return [
        [loXY.x + loNx * halfWidth, loXY.y + loNy * halfWidth], // v0
        [hiXY.x + hiNx * halfWidth, hiXY.y + hiNy * halfWidth], // v1
        [hiXY.x - hiNx * halfWidth, hiXY.y - hiNy * halfWidth], // v2
        [loXY.x - loNx * halfWidth, loXY.y - loNy * halfWidth], // v3
    ];
}
```

### generateOpenRibbon tangent overrides

Add optional `startTangent` and `endTangent` params. When set, replace
the computed tangent at i=0 and i=N−1 respectively.

### Chunker integration

```ts
// Inside seamsByIdx pre-compute
const sampleSpacing = totalArcLength / samples.length;
const lo = arcWalkFromSample(samples, i, -seamDepth, sampleSpacing);
const hi = arcWalkFromSample(samples, i, +seamDepth, sampleSpacing);
seamsByIdx.set(i, {
    loXY: lo, loTangent: lo.tangent,
    hiXY: hi, hiTangent: hi.tangent,
    polygon: buildSeamParallelogram(lo, lo.tangent, hi, hi.tangent, halfWidth),
    ...
});

// Inside the run.forEach trim+ribbon block
const startTangent = incomingSeam?.hiTangent;
const endTangent = outgoingSeam?.loTangent;
generateOpenRibbon(points, halfWidth, widths, startTangent, endTangent);
```

## What does NOT need to change

- `RampRenderer`, `RampTrailGL`, `LayerTransitionController`,
  `TrackRenderState.drawLayer`, `TrackLightingBake` — all
  polygon-shape agnostic or already work with any 4-vertex polygon.
- The shared-vertex invariant test logic from E40.5 — same code, new
  fixture.
- The bundle schema (`rampLength` field) — unchanged.

## Tracker dates

- 2026-06-03: epic opened immediately after E40.6 self-rate. Both
  E40's E40.5 test fixture was a straight x-axis (correctly noted in
  STORIES.md as a known limitation that would need a curved variant —
  this epic delivers that).
