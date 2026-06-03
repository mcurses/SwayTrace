# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E40: unified-seam-geometry — 2026-06-03

- [ ] **User gameplay verification (wh00p drive test).** Load wh00p at night and during day. Drive under the bridge chunk at (5430, 2200) centroid and the BLUE location (5847, 3559). Confirm BLUE dark stripe is gone, floating L=1 triangle is gone, transitions feel smooth. Probe validates code invariants; your drive validates UX.
- [ ] **Decide next epic scope.** E40 completes seam geometry unification. Options: (A) Continue refactoring (E34–E37 splits are partial, 8–12 stories deferred), (B) Gameplay feature (leaderboards/achievements/cosmetics), (C) Perf gate (bundle 35.8 MiB → target <25 MiB), (D) Editor polish (lighting preview, undo/redo improvements), (E) Bug hunt (RED light leak post-E40) or user-requested work.
- [ ] **Audit RED light leak (post-E40).** E38 identified RED light leak under bridges (shadow issue, separate from BLUE). E39/E40 fixed BLUE (chunker overlap). If RED still visible on wh00p night render, file as follow-up epic (likely PointLightGL occluder or Z-buffer issue).

---

## QA Checklist

- [x] Verify no new typecheck errors: `npm run typecheck` (clean)
- [x] Verify no new test regressions: `npm test` (374/377 green, 3 pre-existing Score.test.ts baseline)
- [x] Probe suite: 11-lighting-eval (12/12), 13-ramp-lighting (3/3), 20-wh00p-lighting (16/16), 21-screenspace-bug-inspector (chunks ∩ ramps at shared edges)
- [ ] Manual gameplay: BLUE dark stripe at ramp feet on wh00p (should be gone)
- [ ] Manual gameplay: Floating L=1 triangle during ramp transition (should be gone)

---

## Notes

**Build status:** ✅ webpack clean, 35.8 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 374/377 green (baseline: 3 pre-existing Score.test.ts failures)
**Code quality:** ✅ 90 `any` type decls, 74 `as any` assertions (stable, no E40 growth)
**Self-rating:** 5.0/5.0 (six complete stories, one user AC deferred as documented)
**Gate status:** CLEAR ✅ — All agent stories complete. S40.6 user verification documented as deferred (runs locally).

**E40 highlights:**
- S40.1: LayerChunker overlap → seam-edge synthesis; chunk vertices = ramp corners (shared-vertex invariant)
- S40.2: SeamOverride.rampLength (world units, legacy migration preserves polygon long-axis exactly)
- S40.3: cloneAndCarveRamps deleted (35 LOC, dead code after S40.1)
- S40.4: Per-layer ramp carve (destination-out) deleted; gap filled by warp paint
- S40.5: Shared-vertex invariant test (RED on pre-E40, GREEN post-E40)
- S40.6: Probe 21-screenspace-bug-inspector verified chunks meet ramps at shared edges. All lighting probes 11/13/14/20 green.
- 6/6 stories complete; S40.6 user AC deferred as intentional (runs game locally)
- 374/377 tests green (3 pre-existing baseline failures)
- Zero regressions vs baseline
- Merged E38 (daytime shadow fix), E39 (chunker overlap → world-distance), E40 (unified seam geometry)

**Date of audit:** 2026-06-03
**Auditor:** fresh-minded code review — build/typecheck/tests/code-quality/docs audit
