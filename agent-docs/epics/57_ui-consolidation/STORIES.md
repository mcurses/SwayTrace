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
- [x] MainMenu modal: Esc toggles (single Esc owner — Mantine closeOnEscape disabled after
  probe M2 caught the two-handler close-then-reopen race), outside-click/X close, never
  auto-opens; game renders behind it.
- [x] Play tab = SessionPanel inline mode (full feature set: host/browse/join-by-id/leave/
  settings/start-race — parity checklist ticked in NOTES); standalone popover retired;
  top-left = RoomBadge (session status → opens menu Play).
- [x] Esc inert in editor mode (probe M5 asserts); driving hotkeys untouched.
- [x] Probe 38 (6/6 incl. screenshots landing/menu-play/menu-tracks/menu-garage); jest 660.

### S57.2 — Tracks + Garage sections

**ACs:**
- [x] TrackManagerContent extracted from the 940-line Modal (mechanical; shell deleted);
  Tracks tab hosts it; ui:openTrackManager deep links (editor export, T hotkey) land there.
- [x] Garage: name field, car cards with speed/grip stat bars, car-policy lock state,
  AccountSection sign-in block.
- [x] Gear popover deleted; parity checklist in NOTES — one flow intentionally changed:
  quick track switching is now menu→Tracks→Load (one step more than the old dropdown,
  but one coherent place; flagged for the user review round).
- [x] Probe M3 covers Tracks + Garage (incl. rename-through-menu); screenshots saved.

### S57.3 — Editor promotion + mobile parity

**ACs:**
- [x] Open-editor button in the menu tab bar (desktop only; E hotkey unchanged); hidden on
  touch (probe M6 asserts).
- [x] DEVIATION (better than scaffold): the bespoke MobileMenu drawer is DELETED — the
  hamburger now opens the same fullscreen MainMenu (Play incl. leaderboard / Tracks /
  Garage), so mobile and desktop share one implementation. Touch sizes preserved via
  SessionPanel's device-based sizing. Mobile-only HighscorePanel-in-drawer dropped: it was
  reachable only via the U key, which touch devices don't have (documented dead feature).
- [x] Screenshots: landing-desktop, menu-play, menu-tracks, menu-garage, landing-mobile,
  menu-mobile → agent-docs/visual-probes/ui-consolidation/ for the user review round.
- [x] Probes 34/36/37/38 green; jest 660 pass + 3 baseline; lint 0 errors.
