# E57 — Notes

## Why

User 2026-07-04: editor hidden behind the gear is "a bit weird", UI "weirdly scattered".
Constraint given as a design decision: **on page load you can drive instantly** — the menu is
an overlay you summon, never a lobby you must pass.

## Key design points

- Build on the existing PanelSlot/Sidebar primitives (E32/E33) — no new layout system.
- Feature-parity checklist (ticked 2026-07-07):
  - SessionPanel: host ✓ (Play tab) · browse public ✓ · join by id ✓ · leave ✓ · participant
    count ✓ (RoomBadge + panel) · badge ✓ (RoomBadge) · settings ✓ · start race ✓.
  - Gear popover: name input ✓ (Garage) · car select ✓ (Garage cards, better: stat bars) ·
    track select → menu→Tracks→Load (one step more, one coherent place — flag for user
    review) · open editor ✓ (menu tab bar button).
  - TrackManager: built-ins ✓ · custom list + reorder ✓ · community browse ✓ · import ✓ ·
    export ✓ · publish ✓ · thumbnails ✓ · search ✓ (content moved wholesale).
  - Dropped: mobile drawer HighscorePanel embed (only reachable via the U key — touch has no
    keyboard; dead feature).
- This is the epic most likely to need a user feedback round — end-state screenshots are a
  story AC, and the self-rate should link them.
