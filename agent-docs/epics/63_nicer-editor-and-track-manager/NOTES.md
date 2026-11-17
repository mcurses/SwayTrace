# E63 — Notes

## Before starting

- Scaffolded from stage 5 of `agent-docs/findings/review-2026-11.md`. Stories are refined against the code
  in `/epic-start` step 3 and 4; anything that turns out to be already there is struck with a reason.
- Owner's goal for this stretch: strangers can play without much effort; the editor "is not the main thing
  but should get nicer too". So: remove traps and clutter first (S63.1, S63.4 to S63.6), then discovery.
- Storage changes are the risky part: creators' tracks live only in their browser.

## Found in the code at epic start (2026-11-17)

- `Serializer` is the only reader and writer of stored tracks (one `customTracks` array); every other
  module goes through it. So one-track-per-key (S63.4) is a change inside `Serializer` plus a migration.
- A centerline is always a closed loop (the last node joins the first), so "open loop" cannot happen.
  What can: fewer than three points and no hand-drawn bounds (nothing to drive on). S63.3 reworded.
- A missing start line does not stop a track from being driven: the start is the first checkpoint and the
  line only decides where the car is put when leaving the editor. So it is a hint, not a blocker.
- The wall generator silently removes loops where the centerline crosses itself on one layer; the creator
  sees a road that differs from what they drew. That is the case the bridge hint (S63.7) is for.
- Leaving the editor always saves: Play and the menu's editor button both end in
  `TrackLifecycle.handleEditorExport`, which writes the bundle. There is no way to try a change without
  keeping it, and no way to leave without keeping it (S63.6).
- "New" in the track manager saves an empty "New Track" before the editor opens.
- "Edit" on a built-in track already makes a custom copy, as hand-drawn bounds without a centerline. So
  "remix a built-in" exists but is unlabelled; S63.2 names it and adds the loop template.
- The track manager shows the first 12 tracks as cards and all tracks again as a table; the sort box
  overrides the stored custom order and the table's drag handle does nothing.
- Two React roots: the menu (`src/ui/mount.tsx`, dark theme) and the editor chrome
  (`EditorChromeAdapter`, own MantineProvider). App dialogs for the editor go in the editor chrome root.

## S63.1 — track manager (2026-11-17)

- The table and the ticked-rows selection are gone; every track is a card with its own menu, and clicking
  the picture plays it. An action can no longer reach a track other than the one whose menu was opened.
- The stored custom order (`customTrackOrder`) is no longer read or written: the sort box always overrode it.
  The key is left in place in browsers that have it; nothing depends on it.
- "Browse community tracks" in the toolbar opens the existing server tab.
- Rename and delete ask in Mantine dialogs (`TrackDialogs.tsx`); a test reads the overlay's source to keep
  `prompt(` and `confirm(` out.
- The playtest journey probe (39) now plays a track by clicking its card picture; it passes 6/6.
