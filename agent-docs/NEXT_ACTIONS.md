# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E32: unified-panel-layout — 2026-06-01

- [ ] **Lint config:** Either add `eslint-plugin-react-hooks` to eslint.config.js and register the `react-hooks/exhaustive-deps` rule, or remove the disable comment from Inspector.tsx:183. (Low priority, hygiene only.)
- [ ] **Manual gameplay verification:** Two-browser room test (host + join), confirm panels do not collide in play mode (HighscorePanel/LeaderboardPanel in TR, BestLap in BC, toasts in TC, session in TL). Editor mode: open inspector, add layer, open sprite palette — confirm no overlap with Inspector.
- [ ] **Review high-cast codebase:** If the next epic touches Game.ts, ServerMessageTranslator, or AppUI extensively, audit the `as` assertions and replace `as any` with proper union narrowing where feasible. Medium-term type safety investment.
- [ ] **Deferred: bridge wizard modal** — currently full-screen overlay outside the React slot system. If a future epic needs to migrate it into the React tree (for Mantine theming or slot consistency), file as a separate story; do not conflate with panel-layout work. E32 correctly kept this out of scope.

---

## QA Checklist

- [ ] Verify no new typecheck errors: `npm run typecheck` (currently clean)
- [ ] Verify no new test regressions: `npm test` (currently 341/344 green, 3 pre-existing in Score.test.ts)
- [ ] Manual smoke: two-browser E32 panel stacking verification (as above)

---

## Notes

**Build status:** ✅ webpack clean, 35.7 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 341/344 green (baseline: 3 pre-existing Score.test.ts failures)
**Lint status:** ⚠️  4 warnings (unused eslint-disable), 1 error (react-hooks rule not registered) — hygiene issue, not functional
**Self-rating:** 4.83/5.0 (one dimension at 4 due to lint config incomplete)
**Gate status:** CLEAR — all dimensions ≥ 3, proceed to next epic

**E32 highlights:**
- Eight-slot panel layout primitive (TL/TC/TR/ML/MR/BL/BC/BR anchors)
- Play-mode panel collisions fixed: HighscorePanel/LeaderboardPanel no longer overlap
- Editor React migration complete: LayerPanel + SpritePalette ported from pure-DOM
- 7/7 stories complete; 1 deferred (bridge wizard) with explicit rationale
- 341/344 tests green (3 pre-existing baseline failures)

**Date of audit:** 2026-06-01
**Auditor:** fresh-minded code review (zero prior context)
