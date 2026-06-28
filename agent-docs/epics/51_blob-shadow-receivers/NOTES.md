# E51 — Notes

## Why

User asked (2026-06-29) for mountains and props to RECEIVE shadows, not just cast them.
Confirmed it's cheap: the per-layer caster mask already exists (E49 `ShadowMask`); blob
receivers reuse it with a different clip target. Not a perf overkill (gated off on mobile).

## Key design points

- **Same caster set as the road receiver** (casters strictly above L) → reuse the build.
- **Self-shadowing is intentional and free:** a mountain's own higher-layer blobs are "above L"
  so they darken its lower slope — natural depth. Nothing at ≤ L shadows the blob.
- **Props are covered automatically:** sliced models bake into the same blob pipeline (E45),
  so `getMountainBlobsForLayer` already includes them.
- **Order matters:** blobs are filled AFTER the road shadow pass, so the blob-receiver
  composite must run AFTER the blob fill (a separate call, not inside `drawShadowsForReceiver`).

## Estimate (calibration)

Captured epoch start 1782690392 (2026-06-29). Gut "focused hours"; per the global rule likely
tens of minutes. Logging actual at close.
