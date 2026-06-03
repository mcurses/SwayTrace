# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E38: lighting-regressions — 2026-06-03

- [x] **File E39 (already done — 39_chunker-seam-overshoot/STORIES.md ready).** E38.4 identified the chunker-level root cause (overlap = 2 sample-count mismatch with ramp seamDepth). Bug A (BLUE/RED night artifacts) deferred to E39 for proper chunker rewrite. No more bake-private snap attempts; chunker-level fix required.
- [x] **User gameplay verification (daytime bridge shadow):** User confirmed 2026-06-03 — "noon shadow present - good".
- [x] **User gameplay verification (night artifacts):** User confirmed 2026-06-03 — BLUE/RED still visible (expected; deferred to E39).
- [x] **Audit Track for E34.2 unsafe casts:** Done. `grep "as unknown as {" src/` returns only window-global debug-flag casts (Game.ts, GameLoopDriver.ts, DayCycleHUD.ts, CompositeRenderer.ts, RampRenderer.ts, ParticleSystem.ts). No Track / module property unsafe casts. Clean.
- [x] **Proceed to E39 (chunker-seam-overshoot).** Starting now.

---

## QA Checklist

- [x] Verify no new typecheck errors: `npm run typecheck` (clean)
- [x] Verify no new test regressions: `npm test` (371/374 green, 3 pre-existing Score.test.ts baseline)
- [x] Probe suite: 11-lighting-eval (12/12), 13-ramp-lighting (3/3), 20-wh00p-lighting (16/16 + noon bridge shadow assertion)
- [ ] Manual gameplay: daytime bridge shadow visible at noon on wh00p under chunks
- [ ] Manual gameplay: night BLUE/RED artifacts still visible (deferred to E39)

---

## Notes

**Build status:** ✅ webpack clean, 35.8 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 371/374 green (baseline: 3 pre-existing Score.test.ts failures)
**Code quality:** ✅ 242 `any`, 349 `as` (stable, no growth)
**Self-rating:** 4.8/5.0 (one story incomplete: 38.4 deferred to E39)
**Gate status:** GATED — S38.4 incomplete (1 AC unchecked). Gate = 4.8 < 5. Fix or defer explicitly before next epic.

**E38 highlights:**
- S38.1: Diagnostic overlays (AgentFacade accessors + probe extensions)
- S38.2: Investigation findings (Bug B = L=0 surface mask notches killing shadow)
- S38.3: Fixed daytime bridge shadow (ShadowRenderer unsafe cast regression post-E34.2)
- S38.5: Locked fixes with probe suite (11/13/20 all green)
- S38.4: **DEFERRED to E39** (chunker-level overshoot requires epic-scope rewrite, not patch)
- 4/5 stories complete; S38.4 has 1 AC unchecked (Bug A removal deferred)
- 371/374 tests green (3 pre-existing baseline failures)
- Zero regressions vs baseline

**Date of audit:** 2026-06-03
**Auditor:** fresh-minded code review (zero prior context)
