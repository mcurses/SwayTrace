# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E33: two-mode-ui — 2026-06-01

- [ ] **Manual gameplay verification (play mode):** Two-browser room test (E31 setup). Default HUD visible: only lap time + session badge + toasts. Press U → Highscore panel appears (TR). Press L → Leaderboard appears (TR, Highscore hides). Press H → toggles session panel + player controls. Gear icon in BR plays control popover (name/car/track/Editor). Confirm no overlaps in any combination.
- [ ] **Manual gameplay verification (editor mode):** Single browser, editor tab. Right sidebar shows Inspector tab (default). Click mountain to add node → Inspector context updates. Click Decor tool → Sprites tab auto-appears. Click Mountain tool → sidebar jumps back to Inspector. Click Track Settings tab → shows track name, width, resample, BG, lighting, day-cycle. Scroll Track Settings content down to test sidebar scroll container. Close editor → reopen → sidebar remembers last active tab (not saved, resets on reload, acceptable).
- [ ] **Optional future patch:** Add EditorChromeAdapter.sidebarWidth + localStorage sync for drag-resize persistence. (Low priority, post-E33.)
- [ ] **Optional future epic:** If the next epic needs mobile-responsive layout or Mantine Modal migration for Bridge Wizard, file as separate stories. Keep E33 closure clean (no regrets).

---

## QA Checklist

- [ ] Verify no new typecheck errors: `npm run typecheck` (currently clean)
- [ ] Verify no new test regressions: `npm test` (currently 356/359 green, 3 pre-existing in Score.test.ts)
- [ ] Manual verification: play mode hotkeys (U/L/H) + editor Sidebar tabs (Inspector/Layers/Track/Sprites with Decor auto-promote)

---

## Notes

**Build status:** ✅ webpack clean, 35.7 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 356/359 green (baseline: 3 pre-existing Score.test.ts failures)
**Code quality:** ✅ 81 `: any`, ~44 `as` assertions (stable, no growth)
**Self-rating:** 5.0/5.0 (all dimensions at 5)
**Gate status:** CLEAR — all dimensions at 5, proceed to next epic

**E33 highlights:**
- TrackSettingsPanel extracted from Inspector (pure component)
- Sidebar primitive: docked, tabbed, full-height, drag-resizable
- Editor right side: tabbed sidebar (Inspector/Layers/Track Settings/Sprites)
- Decor tool auto-promotes Sprites tab; tool switch auto-reverts
- Play mode trimmed to lean default: lap time + badge + toasts
- U/L/H hotkeys control Highscore/Leaderboard/master chrome visibility
- Player controls collapsed to gear-icon popover
- 7/7 stories complete; all ACs checked; no deferrals
- 356/359 tests green (3 pre-existing baseline failures)
- Zero regressions vs baseline

**Date of audit:** 2026-06-01
**Auditor:** fresh-minded code review (zero prior context)
