# E57 — Notes

## Why

User 2026-07-04: editor hidden behind the gear is "a bit weird", UI "weirdly scattered".
Constraint given as a design decision: **on page load you can drive instantly** — the menu is
an overlay you summon, never a lobby you must pass.

## Key design points

- Build on the existing PanelSlot/Sidebar primitives (E32/E33) — no new layout system.
- Feature-parity checklists (SessionPanel, gear popover, TrackManager) live here and get
  ticked during S57.1/S57.2 so nothing silently drops:
  - SessionPanel: host, browse+search public, join by id, leave, participant count, badge.
  - Gear popover: name input, car select, track select, open editor.
  - TrackManager: built-ins, custom list + reorder, community browse, import, export, publish,
    thumbnails, search.
- This is the epic most likely to need a user feedback round — end-state screenshots are a
  story AC, and the self-rate should link them.
