# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E41: curved-seam-geometry — 2026-06-03

- [ ] **User gameplay verification (E41.6, deferred).** Load wh00p. Drive the curved bridge sections near (5430, 2200) centroid and (5847, 3559) BLUE/ramp location. Confirm seam visuals are clean (no floating triangles, no popping, smooth transitions). Probe validates geometry; your drive validates UX feel.
- [ ] **Update PROGRESS.md notation (minor).** Clarify the "6/6 Complete" claim when 1 AC is user-deferred. Suggested: "6/6 stories (18/19 ACs; 1 user-deferred per rules)" or move the deferred AC explanation into the PROGRESS entry itself.
- [ ] **Decide next epic scope.** E41 completes arc-walk geometry on curves. Options: (A) E34–E37 refactoring splits (partial, 8–12 stories deferred), (B) Gameplay features (leaderboards, achievements), (C) Perf (bundle 35.8 MiB → <25 MiB), (D) Editor polish (lighting preview, undo/redo), (E) Bug hunt (RED light leak post-E40, if still visible).
- [ ] **Audit bundle size.** Currently 35.8 MiB (E01 target: <25 MiB). E41 adds arc-walk code (negligible, ~100 LOC). Consider profiling next: are static images the bottleneck? Can webpack tree-shake unused probes (AgentFacade is dev-only)? Deferrable to dedicated perf epic.

---

## QA Checklist

- [x] Verify no new typecheck errors: `npm run typecheck` (clean)
- [x] Verify no new test regressions: `npm test` (383/386 green, 3 pre-existing Score.test.ts baseline)
- [x] Probe suite: 11-lighting-eval (12/12), 13-ramp-lighting (3/3), 20-wh00p-lighting (16/16), 21-screenspace-bug-inspector (parallelogram with tilted edges, chunks meet ramp at shared vertices)
- [x] Arc-walk utility tests: 8/8 green (walk by 0, spacing, quarter-circle, tangent perp, negative deltaArc, wrapping, fractional)
- [x] Curved-fixture invariant test: RED on pre-E41.2, GREEN post-E41.2
- [ ] Manual gameplay: drive wh00p curved bridge sections; confirm clean seam visuals

---

## Notes

**Build status:** ✅ webpack clean, 35.8 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 383/386 green (baseline: 3 pre-existing Score.test.ts failures)
**Code quality:** ✅ 264 `any` type decls, 69 `as` assertions (stable, zero E41 growth)
**Self-rating:** 4.8/5.0 (six complete stories, one user AC deferred as documented, minor docs inconsistency flagged)
**Gate status:** CLEAR ✅ — All agent stories complete. E41.6 user verification documented as deferred (runs locally). One unchecked AC doesn't block epic per project rules.

**E41 highlights:**
- S41.1: arcWalkFromSample utility + centerlineTangentAt helpers; 8/8 unit tests green
- S41.4: Curved-fixture invariant test (S-shape centerline); RED→GREEN after fix
- S41.2+S41.3: buildSeamParallelogram (4-vertex, per-end tangent vectors); arc-walk integration in chunkByLayer
- S41.5: Zero source-code changes to RampRenderer/RampTrailGL/LayerTransitionController; all probes green
- S41.6: Probe 21 shows parallelogram with tilted edges; chunks meet ramp at shared vertices. PATCHES.md P105/P106 updated. User gameplay verification deferred (documented in STORIES.md).
- 6/6 stories complete; 1 AC deferred (user-deferred per rules)
- 383/386 tests green (3 pre-existing baseline failures)
- Zero regressions vs baseline
- Parallelogram geometry correct on curves; shared-vertex invariant holds at any curvature

**Docs inconsistency flagged:**
- PROGRESS.md + EPICS.md claim "6/6 Complete"
- STORIES.md shows 18/19 ACs checked (S41.6 AC 4 unchecked, deferred)
- Per project rules, user-deferred ACs don't block epic completion
- Recommended: clarify PROGRESS.md entry or add note to STORIES.md explaining the deferred AC

**Date of audit:** 2026-06-03
**Auditor:** fresh-minded code review — build/typecheck/tests/code-quality/docs audit
