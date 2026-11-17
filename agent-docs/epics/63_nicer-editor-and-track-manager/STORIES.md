# E63 — A nicer editor and track manager

**Goal:** someone who has never seen the editor can make a drivable track, cannot lose it by
accident, and can find their way around the track manager. The editor is not the main thing of
the game; this epic removes the traps and the clutter, it does not add tools.

## Current state

From the 2026-11 review (`agent-docs/findings/review-2026-11.md`, stage 5 and the maturity table):

- The track manager has a ten-button toolbar that acts on a ticked selection, next to per-card
  menus that do the same things; rename and delete use the browser's native prompt and confirm.
- A new track starts from nothing. A built-in track cannot be used as a starting point. Nothing
  tells a creator that a loop is open, crosses itself or has no start line.
- No autosave and no warning when the tab closes with unsaved changes. All tracks live in one
  browser-storage entry, so one failed write or one corrupt entry affects every track.
- Leaving the editor and testing a track are tied to saving.
- Bridges exist but nothing points to them; the bridge wizard and several confirmations are
  native browser dialogs.
- The track settings show every advanced field at once. Publishing lives in the track manager,
  needs a sign-in the creator is not led to, and publishing twice makes a second copy.

## Findings Reference

- `agent-docs/findings/review-2026-11.md`
- `src/ui/TrackManagerOverlay.tsx`
- `src/editor/Serializer.ts`, `src/mode/EditorPersistence.ts`, `src/mode/EditorManager.ts`,
  `src/mode/EditorInputHandlers.ts`
- `src/editor/react/EditorChrome.tsx`, `EditorChromeAdapter.tsx`, `TrackSettingsPanel.tsx`,
  `HotkeyHelpModal.tsx`
- `src/net/TrackSharingClient.ts`, `src/net/AuthClient.ts`

## Non-Goals

- No new drawing tools, no change to how a track is turned into road, walls or lighting.
- No change to driving: physics, input mapping and boost stay as they are; the driving golden
  tests stay green and are never regenerated.
- No server-side moderation changes beyond what publish and report need.

## Guard rail

Creators' stored tracks are never rewritten without a backup copy being kept, and every storage
change is covered by a test that starts from the old stored shape.

## Stories

### S63.1 — The track manager has three toolbar actions and one menu per track

**ACs:**
- [x] The toolbar holds only New track, Import and Browse community tracks; everything that
      acts on one track (play, edit, rename, duplicate, share, export, delete) is in that
      track's own menu and acts on that track.
- [x] Rename and delete use dialogs of the app (with the track's name in them), not the
      browser's prompt and confirm.

### S63.2 — A new track can start from a simple loop or from a built-in track

**ACs:**
- [x] "New track" offers an empty track, a ready-made loop with a start line, and a copy of a
      built-in track; each opens in the editor and is stored only when the creator saves.
- [x] A copy of a built-in track never changes the built-in one.

### S63.3 — The editor says in plain words what stops a track from being drivable

A centerline always closes itself, so an "open loop" cannot happen (see NOTES).

**ACs:**
- [x] Too few points to make a road, a centerline that crosses itself on the same layer, and a
      missing start line are each detected by a tested function and shown as a plain message in
      the editor.
- [x] Test and Publish refuse a track with nothing to drive on and say why; a crossing and a
      missing start line are shown as hints and do not block; saving stays possible.

### S63.4 — Each track has its own storage entry

**ACs:**
- [x] Tracks are stored one per key with a small index; an existing single-entry store is
      migrated on first load, the old entry is kept as a backup, and a test starts from the old
      shape.
- [x] A failed write of one track leaves the others untouched and is reported, not shown as
      "Saved".

### S63.5 — Unsaved work survives a closed tab

**ACs:**
- [x] While editing, a draft is written at most every few seconds after a change; opening the
      editor on a track with a newer draft offers to restore it or discard it.
- [x] Closing or reloading the tab with unsaved changes asks first.

### S63.6 — Exit and Test are separate from Save

**ACs:**
- [x] The editor has a visible Exit that asks what to do with unsaved changes (save, discard,
      stay).
- [x] Test drives the track as it is in the editor without writing it to storage, and returns
      to the editor with the unsaved state intact.

### S63.7 — Bridges can be found, and the editor asks in its own dialogs

**ACs:**
- [x] The bridge wizard and the editor's confirmations (import over current track, delete many
      nodes or mountains, discard manual bounds) are dialogs of the app.
- [x] A hint appears when a centerline crosses itself: "make this a bridge", leading to the
      wizard.

### S63.8 — Advanced track settings are behind a toggle

**ACs:**
- [x] The track settings panel shows the few settings a first track needs; the rest appear
      after "Show advanced", and the choice is remembered.

### S63.9 — Publishing happens in the editor and is honest about what follows

**ACs:**
- [x] Publish is available in the editor; a creator who is not signed in is led through sign-in
      and returned to the same track.
- [x] After publishing the creator reads that the track waits for moderation; publishing the
      same track again updates the published one instead of creating a second.
- [x] A community track has a Report action that reaches the moderation list.

### S63.10 — An editor journey is checked in the browser

**ACs:**
- [ ] A browser probe makes a track from the loop template, adds a bridge, tests it, saves,
      reloads the page, finds the track again, and passes.
