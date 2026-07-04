# E57 — UI consolidation

**Goal:** the scattered UI gets one coherent home without touching instant-drive: a single menu
overlay with Play / Tracks / Garage / Editor sections replaces the gear-popover grab-bag; the
editor is promoted to a first-class entry; HUD placement stays consistent. The user's words:
"so much of the UI is weirdly scattered".

## Current state (2026-07-04 UI map)

- Page load: instant drive, no splash ✅ (must stay).
- Scattered surfaces: SessionPanel badge top-left; gear popover bottom-right holds player name
  + car select + track select + "Open editor"; TrackManagerOverlay modal reachable from the
  gear's track field or editor export; Highscore (U) / Leaderboard (L) hotkey panels top-right;
  BestLapDisplay bottom-center; MobileMenu drawer duplicates the set on mobile.
- Slot system exists: `PanelSlot` 8-anchor primitive (E32) + `Sidebar` (E33) — build on these.

## Approach

One `MainMenu` overlay (hotkey Esc + a visible button), four sections:
- **Play** — absorbs SessionPanel (host/browse/join, race start affordance from E53, invite
  link from E54).
- **Tracks** — absorbs TrackManagerOverlay (browse/import/export/publish + moderation badges
  from E56).
- **Garage** — player name, car select (policy-aware from E55), sign-in state (E56).
- **Editor** — one prominent button (desktop), replacing the buried popover entry.

The top-left session badge stays as the in-game shortcut into Play; gear popover shrinks to
actual settings or disappears. Mobile drawer reuses the same sections. Screenshots at every
story — this epic is where user feedback is most likely; expect a revision round.

## Findings Reference

- `src/ui/AppUI.tsx`, `src/ui/components/PanelSlot.tsx`, `SessionPanel.tsx`,
  `PlayerControlsButton.tsx`, `TrackManagerOverlay.tsx`, `MobileMenu.tsx`.

## Non-Goals

- Editor-internal chrome (E33 did that). Restyling the HUD (positions stay). New art/branding.

## Stories

### S57.1 — MainMenu shell + Play section

**ACs:**
- [ ] `MainMenu` overlay: opens via Esc + a persistent button; closes via Esc/outside-click/X;
  game keeps rendering behind it (paused input only while typing); never auto-opens on load.
- [ ] Play section = full SessionPanel feature set moved in (host/browse/join/leave/settings/
  start race); the old standalone popover retires; the top-left badge becomes "open menu →
  Play". No feature lost (checklist against SessionPanel's current capabilities in NOTES).
- [ ] Keyboard/hotkeys unaffected while driving (Esc only opens menu when not in editor).
- [ ] Playwright screenshot probe: menu open/closed both modes; jest at baseline.

### S57.2 — Tracks + Garage sections

**ACs:**
- [ ] Tracks section embeds the TrackManager content (built-ins, custom list, community
  browse, import/export, publish) — the separate modal retires; deep entry points (editor
  export) land on this section.
- [ ] Garage section: player name field, car picker with stat hints (speed/grip bars so the
  2.33× spread is visible), lock state under room car policy (E55), sign-in block (E56).
- [ ] Gear popover is gone (or reduced to genuinely-settings if any remain); nothing that
  lived in it is unreachable (checklist in NOTES).
- [ ] Screenshot probe extended to both sections.

### S57.3 — Editor promotion + mobile parity

**ACs:**
- [ ] Editor gets a first-class entry in the menu (desktop); `E` hotkey unchanged; mobile
  hides it (editor is desktop-only per E42 scope).
- [ ] MobileMenu drawer renders the same four sections (Editor hidden) instead of its bespoke
  stack; touch targets ≥ 44 px.
- [ ] End-state screenshots (desktop play, desktop menu each section, mobile drawer) saved to
  `agent-docs/visual-probes/ui-consolidation/` for the user review round.
- [ ] Full suite + jest at baseline.
