# E44 — Notes

## Origin

User-directed perf push (2026-06-11). The composite chain's `multiply`/`screen`/`source-in` blends + large-canvas `drawImage`s are the architecture-level Safari Canvas2D ceiling identified in the perf analysis; micro-opts (P126/P127) shave it, GL removes it.

## Key design constraints

- **Main canvas stays 2D in v1.** A canvas can hold only one context type; converting the main canvas would force EVERY draw path (cars, particles, UI, decor) through GL at once. The offscreen-GL + single final blit pattern is incremental and already proven by `RampTrailGL`.
- **Vector rasterization stays in Canvas2D.** Metaball fills / shadow paths / lamp sprites rasterize into viewport-sized scratch canvases (cheap — they're already drawn per frame today) and enter GL as textures. Texture upload of a 390×844 scratch ≈ 1.3 MB — measure on device; if uploads dominate, reduce scratch count by merging z-runs.
- **Z-order interleave** is the hard part: per layer the order is surface → ramps → shadows → mountains → trails → lit → lamps → collectibles. v1 may group consecutive 2D passes into one scratch per layer to bound texture uploads. Document whatever split ships.
- **Fallback is sacred.** Any GL failure must leave a working Canvas2D game. Default-on only lands in S44.5 after the parity probe exists.
- iOS WebKit JIT crash (P125) is unrelated to rendering — GL neither fixes nor worsens it; particle allocator stays disabled on mobile (P120).

## Perf evidence to beat (M4 Chrome baseline, see logs/ session data)

- composite ≈ 0.58 ms avg of 0.88 ms total frame; recvShadow 0.34 ms is the largest single pass.
- The win target is mobile Safari, where the same chain is estimated several× more expensive. No real-device numbers exist yet — capture `?debug=1` live-debug from an iPhone before/after if the user can drive a session (S44.4's counters make this possible).

## Prerequisite

E43 (canvas memory) ships first — content-sized layer canvases change texture sizes/origins; building GL on top of the final shapes avoids rework.
