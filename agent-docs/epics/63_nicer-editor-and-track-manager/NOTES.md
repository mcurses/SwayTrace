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

## S63.4 — one storage entry per track (2026-11-17)

- Layout: `customTracks.track.<id>` holds one track, `customTracks.index` holds the order
  (`{version: 2, ids}`), and the old `customTracks` array stays untouched as the backup after migration.
  Logic is in `src/editor/trackStorage.ts`; `Serializer`'s storage methods call it, so no caller changed.
- The entries are the truth, the index only gives the order; an entry the index misses is found by
  scanning keys, an index line without an entry is skipped and never pruned.
- Migration runs on the first storage call that finds the old array without an index; the index write is
  the commit point. If it runs out of room, every copied entry is removed again and reading continues
  from the old array; it is retried on later calls. While it keeps failing, saving is refused (the old
  array is about to become the backup) and deleting is allowed, because that is how room is freed.
- Cost to know: the backup roughly doubles the bytes in use. A creator with more than about 2.5 MB of
  tracks cannot migrate until they delete something. Removing the backup would need a step the creator
  confirms; none is built.
- An unreadable entry is left out of the list and kept; before a save under the same id replaces it, its
  raw value is copied to `customTracks.corrupt-backup.<ts>.track.<id>`.
- 30 tests in `Serializer.storage.test.ts`, including migration from the old shape, rollback, and a
  failed write of one track. The editor-keys probe (41) reads the new entries.
- Built by an opus subagent, checked and committed by the coordinator.

## S63.6 — Exit and Test (2026-11-17)

- One editor session runs from opening the editor until it is left. `ModeCoordinator` owns it and records
  the track that was driven when the editor opened. Every way out (the Exit button, the menu's editor
  toggle, the P key, the agent's `enterPlayMode`) goes through `planExit` in `src/mode/editorExit.ts`.
- Leaving: no unsaved changes, or an empty track that was never stored, leaves at once. Otherwise a
  Mantine dialog in the editor asks Save and exit / Discard and exit / Stay. A failed save keeps the
  editor open. Discard writes nothing: a stored track is driven as stored, a never-stored one returns to
  the track driven before. The agent path chooses "save", as the old Play did.
- Test drives a deep copy of the editor's track (normalised and with walls built on the copy, so the
  editor itself is untouched). The copy lives in memory only (`src/editor/testDriveCopy.ts`); the
  play-side lookups read it first through `Integrations.getPlayableTrackBundle`. Storage, the track
  manager and publishing never see it. Opening the editor during a test returns to the unsaved work,
  dirty mark included; asking for another track then says to exit first.
- Multiplayer: a room this player hosts does not follow a load of the unsaved copy, and sharing it is
  refused with a notice that the track is not saved. Others keep the room's track. Best laps are still
  recorded under the track's id during a test (unchanged; an open choice for the owner).
- `editor:requestPlay` is now `editor:requestTest`; `handleEditorExport` is gone (the old round-trip
  test with it).

## S63.3, second half — issues shown in the editor (2026-11-17)

- The editor shows `validateTrack`'s messages under the action bar, red for what stops driving, yellow
  for hints (`src/editor/react/TrackIssuesList.tsx`). They are recomputed in
  `EditorPersistence.refreshDirtyIndicator`, which runs after a committed change, a load, undo/redo and
  save, never per frame. `TrackIssuesCache` re-checks only when the track id or `updatedAt` moved and
  tells the chrome only when the list changed.
- `drivableRefusal(bundle)` in `src/editor/trackIssuesGate.ts` is the check Test uses: with no road, Test
  stays in the editor and says "Cannot test yet: ..." in a toast. Publish (S63.9) should call the same
  function; there is no Publish in the editor yet, so that half of the AC is the exposed check.
- Hints never block anything, and saving never asks.

## S63.2 — new track from a template (2026-11-17)

- "New track" opens a dialog (`src/ui/components/NewTrackDialog.tsx`): Simple loop (preselected), Empty
  track, Copy of a built-in track with a picker. The starts are built in memory by
  `src/editor/trackTemplates.ts` and opened as editor drafts; nothing is stored until the creator saves.
- The loop is an eight-point oval with a start line across the road at its first point. It passes
  `validateTrack` with no issues and has no hand-drawn bounds, so its walls come from the normal
  generator (a test runs `BoundsGenerator` on it).
- A built-in copy turns the built-in's walls into hand-drawn bounds, as before, but builds new arrays; a
  test with a deep-frozen built-in proves it is only read. "Edit" on a built-in track now opens the same
  kind of unsaved copy (named "<track> (copy)") instead of saving one first.
- `actions.openEditor` takes a track id or `{ draft: bundle }`. The empty-draft rule stays in one place,
  `planExit`: an untouched empty draft leaves without asking and stores nothing; any other unsaved draft
  asks on Exit.
- Opening a track while the editor is already open (or during a test drive) keeps the open work and says
  to exit first.

## S63.5 — unsaved work survives a closed tab (2026-11-17)

- While the editor is shown and the track has unsaved changes, a copy is written every 5 seconds, but only
  if the track changed since the last write. One slot, key `editorDraft.v1` (it does not start with
  `customTracks`, so track storage never sees it). Code: `src/editor/editorDraft.ts` (slot),
  `src/editor/draftAutosave.ts` (timer, started when the editor is shown and stopped when it is hidden;
  nothing runs per frame).
- An untouched empty track that was never stored is not written (same rule as Exit: nothing worth keeping).
- A failed write never blocks editing; it shows one toast per editor session.
- Cleared after a successful Save, after Save and exit, and on every way out that ends the session (Discard
  and exit, leaving without changes). A test drive keeps it: hiding the editor writes it once more.
- Opening the editor: the draft is offered when it is for the track being opened and newer than the stored
  one, or when it is for a never-stored track and the editor opens on a track that is not stored (new
  track, template). A draft for another stored track is not offered; the slot is single, so autosaving
  another track replaces it. The question is a Mantine dialog ("Restore unsaved work" / "Discard it"), no
  Escape or click-outside, and autosave pauses while it is open so the waiting draft is not overwritten.
  Restore opens the draft as the working copy, marked unsaved.
- The browser's own leave warning (`beforeunload`) is attached while the editor is shown and removed when
  it is hidden. The decision `shouldWarnBeforeUnload` is Exit's: it warns exactly when Exit would ask.
- Not verifiable without a browser: the real leave warning dialog and a reload round trip.

## S63.7 — the editor asks in its own dialogs (2026-11-17)

- No `confirm(`, `prompt(` or `alert(` is left in `src/mode` or `src/editor/react`; a test reads every source
  file there and fails if one comes back. The storage-full alert in `trackStorage.ts` stays as it was.
- One confirm dialog (`ConfirmDialog.tsx`) is asked through the chrome adapter: `askConfirm(request)` gives
  a promise that is true on the confirm button and false on Cancel, Escape, the close button, or when the
  editor is hidden. The wording of the four questions (import over the current track, delete more than 5
  nodes, delete more than 5 mountains, discard manual bounds on Rebuild) is in `src/editor/confirmCopy.ts`.
  With no chrome the answer is no. The delete key is handled at once and the deletion runs after "yes".
- The bridge wizard is a Mantine dialog (`BridgeWizardDialog.tsx`) with the same fields (ids `bw-layer`,
  `bw-kind`, `bw-launch`, `bw-rails`, `bw-error` kept) and the same check, `parseBridgeWizardInput`, now
  reached through `buildBridgeOptions`. A wrong entry keeps the dialog open and says why. Enter builds,
  Escape cancels.
- The self-crossing entry in the issue list has a "Make this a bridge" button. The wizard needs 2 or more
  selected nodes and nothing selects them automatically (which piece of a crossing is the bridge is the
  creator's choice, and finding the crossing's nodes would mean changing `trackValidation`). So the button
  switches to the Select tool and says "select 2+ nodes first (drag a marquee...)" when the selection is
  too small, and the hint under the button says what to select. With 2 or more selected nodes it opens the
  wizard.
- Not verifiable without a browser: how the dialogs look and focus, and the Enter/Escape feel.

## S63.8 — advanced settings behind one switch (2026-11-17)

- The action bar has a "Show advanced" switch, off by default and remembered in the browser under
  `editor.showAdvanced` (unreadable or blocked storage just means off).
- Always visible: track name, tools, road width, start line, bridge, mountains and decorations, plus
  Exit, Test, Save, Export, Import, Undo/Redo and the node width/layer fields.
- Behind the switch: resample count, auto-shrink, the ramp seam values of a node, deep background,
  background layers, light and day-cycle controls, Rebuild from centerline, Rebake lighting, 3D Model.
  Nothing is removed: with the switch on, every control is where it was.
- Which control is advanced is one list in `src/editor/react/advancedSettings.ts`, with the remembered
  state beside it; the panels ask `isControlShown`. "Re-slice" on a selected sliced model stays visible
  because it belongs to the selection, not to the settings.
- Not verifiable without a browser: how the bar looks with the switch, and the reload round trip.

## S63.9 — publishing from the editor, with moderation said plainly (2026-11-17)

- What decides "same track" on the server: `POST /tracks` updates in place only when the upload names
  the earlier server id (`previousSharedId`) and that track belongs to the caller's account; another
  account's id is refused (403). The client never sent that id, so every publish made a new upload.
  The server needed no change for this: a test now proves an update keeps the id, leaves one track in
  "mine", and sends it back to review.
- The client remembers, per local track, which server id it was published as and by which account
  (`publishedTracks.v1` in the browser, apart from track storage; `src/editor/publishedLinks.ts`). It
  sends that id only for the same account. A track downloaded from the server (`shared_<id>`) sends its
  own id; the server decides whose it is and a refusal says to save an own copy first. The note lives in
  one browser: publishing the same track from another browser still makes a second upload.
- Publish sits in the editor's action bar and opens an app dialog (`PublishDialog.tsx`); the steps and
  words are `PublishController` / `publishDialogText` in `src/editor/trackPublish.ts`. A track that
  cannot be driven is refused with the `drivableRefusal` reason. An unreachable server is said as such.
- Unsaved changes: the dialog says "Your unsaved changes are saved first." and the button reads "Save
  and publish". What is sent is the stored track.
- Sign-in: the redirect only returns to the site's root, so before leaving the editor saves unsaved
  changes (the dialog says so) and notes the track (`publishAfterSignIn.v1`, 30 minutes). A page that
  comes back from sign-in (token or sign-in error in the URL) reopens that track in the editor with the
  publish dialog; the creator presses Publish once more. Any page load drops the note. The server's
  return-URL rule is unchanged.
- After publishing the dialog says the track waits for a moderator before it shows in the community list
  and that the direct link works now, with the link and a Copy button. A re-publish says the published
  one is updated and waits for a moderator again. Server refusals are shown as "The server did not
  accept the track: <reason>".
- The track manager's "Publish to the server" now opens the editor on that track with the same dialog.
- Report: each card in "Browse server" has a Report button; an app dialog asks, then says what the
  server answered (reported, reported before, not signed in with sign-in buttons, own track, gone,
  refused with the reason, unreachable). The server's report answer gained `alreadyReported` (a repeat
  from the same account already did not count; now it says so).
- Not verifiable without a browser and a real Discord app: the round trip through the provider, the
  editor reopening after it, how the dialogs look, and the clipboard copy.

## S63.10 — the editor journey checked in a real browser (2026-11-17)

- The probe is `scripts/probes/44-editor-journey.mjs` (`node scripts/visual-probe.mjs 44-editor-journey`).
  It runs in a fresh browser profile at 1600x900 and walks the whole journey: the New track dialog and
  its built-in picker, the empty track and Test refusing it, the loop template, a crossing made by
  dragging a point, "Make this a bridge" and the bridge wizard (a wrong value, then a valid one), the
  "Show advanced" switch and that it is remembered, Test and back with P, the draft kept every 5 s, a
  reload and Restore, Save, Exit with and without changes (Stay, Discard), the card after a reload
  (play, rename, delete), Publish while signed out, and Report on a community card. Every step is
  checked through the page and the agent API, and every step has a screenshot under
  `agent-docs/visual-probes/editor-journey/` (with `checklist.json`). It also checks that no browser
  prompt, confirm or alert appears.
- Fixed because the browser showed it:
  - The editor's own Mantine provider had no colour scheme. Mantine keeps the scheme as one attribute
    on `<html>`, so opening the editor turned every dialog white, the menu's dialogs too, and drew the
    "Show advanced" label black on the dark action bar. It is now dark like the menu. No unit test:
    it is a provider/styling setting; the screenshots show it.
  - Editor messages at the bottom centre caught clicks for their 2.5 s, so a click on a track point
    under one did nothing. The messages and their slot now let clicks through (`PanelSlot`
    `passThrough`, unit-tested).
  - A new track from a template or a built-in copy, and a restored draft, opened at the old view: the
    loop's lower half was off-screen and its right side under the sidebar. They now open framed in the
    space between the panels (`EditorViewport.fitToView` insets, unit-tested). F uses the same framing.
- How the probe works around things on purpose:
  - The dev server only offers the fake sign-in, which the publish dialog hides on purpose. The probe
    answers `/auth/providers` with `discord` inside the page so the signed-out dialog shows a sign-in
    button. It never clicks it, and no outside service is contacted.
  - A layer out of range (99) is stopped by the number field itself: the browser says "Value must be
    less than or equal to 5." and the wizard stays open. The wizard's own error line shows only for
    values the field accepts.
  - The "Show advanced" switch is clicked on its label, as a person would; Mantine hides the input.
- Seen, not changed:
  - The crossing hint sits under the action bar and covers points near the top centre of the canvas.
  - At 1600 px the action bar wraps the help button (and, with advanced on, the expert buttons) onto
    a second line.
  - The first-visit "How to drive" card stays visible behind the menu.
- Probes `39-playtest-journey` and `41-editor-keys` still pass.
