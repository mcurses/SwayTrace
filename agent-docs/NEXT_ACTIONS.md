# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E20: parallax-bg-editor — 2026-05-24

- [x] Monitor sprite loading in WorldRenderer.ensureBgSpriteLoaded for 404s or slow CDN response. — done as a `console.warn` on `img.onerror` (one-time per failed src via the existing Map dedup). Lighter than a toast; visible in DevTools.
- [x] Consider a follow-up cleanup patch: BackgroundData.ts still contains legacy preset definitions (starField, jungle). — verified BackgroundData IS still actively used (Game.ts:217-218, 847-848 fallback path; TrackManagerOverlay.tsx uses 'starField' default; test fixture references it). Migration is NOT complete enough to delete. Deferred.
- [x] Proceed to next epic when ready — proceeding with E21.
