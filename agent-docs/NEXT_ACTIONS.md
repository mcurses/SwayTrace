# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E25: realistic-lamp-light — 2026-05-31

- [ ] User visual verification (all four stories): (25.1) night drive, confirm lights illuminate road only, void stays black; (25.2) drive past lamps, confirm visual placement on kerb (not center road); (25.3) cross a bridge at night, confirm lamps below are dark, lamps above illuminate; (25.4) park under a lamp, rotate car, confirm shadow rotates smoothly.
- [ ] If user reports performance issues on shadow pass, profile rampTrailGLMs + applyCarShadowToLitCanvas and consider batching or scratch canvas pooling.
- [ ] Update README feature list to mention car shadows + bridge-aware lamp z-order.
- [ ] Consider filing E26 as multi-player car shadows if user feedback is positive (currently out of scope per STORIES.md line 82).
- [ ] Proceed to next epic when gate clear (build, typecheck, tests pass; user visual verification complete).
