# E16 — Editor UI in React/Mantine

User ask (2026-05-24): "lol is the editor ui still canvas? i thought we
switched to react completely. … redesign editor ui in cool useful react
with a good concept and use /epic-start on it".

## Context

The world view stays Canvas2D — that part is correct and not in scope.
The **chrome** around the canvas (toolbar, settings panels, mountain
stats, hotkey modal) is currently ~900 lines of imperative `document.
createElement` DOM in `src/editor/EditorUI.ts`, separate from the rest
of the app which already uses React + Mantine (`src/ui/AppUI.tsx`,
`TrackManagerOverlay`, `LapHUD`, `BoostBar`, `HighscorePanel`). The
imperative chrome is hard to extend (every new control needs hand-rolled
DOM + querySelector lookup + manual show/hide), styling is one-off
injected `<style>` tags, and reactive state pushes are scattered
(`updateNodeSelection`, `updateValues`, `updateMountainSelection`,
`setUndoState`, `setSaveDirty`, …).

## The concept

A *game-tool feel*, not a form-fill feel. Inspired by Aseprite / Figma:

- **Left rail (icon-only tool palette)** — 36×36 buttons stacked: Pen,
  Select, Finish, Decor, Brush, Mountain. Active tool gets an accent
  ring. Hotkey shown in tooltip. Always visible.
- **Right inspector (context-sensitive panels)** — what you see here
  depends on what's selected:
  - Nothing selected → Track settings (Width, Resample, Auto-Shrink,
    Deep BG, Track name) collapsed by default.
  - Node(s) selected → Node panel (Type label, Width, Layer, Seam
    overrides). Shows "N selected" for multi.
  - Decoration selected → Decoration panel.
  - Mountain(s) selected → Mountain stats panel (Base / Peak /
    Radius / Seed; bulk-edit when count > 1).
  - Mountain tool active → Mountain brush settings (Base, Peak,
    Radius, Spacing) above the inspector.
- **Top action bar** — Play, Save (with dirty dot), Undo / Redo, Export,
  Import, Rebuild (danger), Hotkeys. Sticky at the top.
- **Layer panel** stays where it is (already its own component) but
  gets dressed in Mantine.
- **Hotkey modal** uses Mantine `Modal` instead of bespoke DOM.

Keep the canvas full-bleed under the chrome — chrome floats on top with
subtle backdrop blur so the world is always visible.

## Story 16.1 — React shell for the editor chrome

- [ ] `src/editor/react/EditorChrome.tsx` is the root React component
  for the editor overlay. Mounts/unmounts via `EditorManager.show()` /
  `.hide()` exactly like the current `EditorUI`.
- [ ] Receives an `EditorChromeApi` props bag exposing read state
  (current tool, selection summaries, save-dirty, undo-state, ...) and
  write callbacks (the same callbacks `EditorUICallbacks` already
  defines, ported 1:1). No new behavior in 16.1 — just the shell.
- [ ] EditorManager constructs `EditorChrome` instead of `EditorUI`.
  Both files exist side-by-side until 16.5 deletes the old one.

## Story 16.2 — Tool palette + action bar in Mantine

- [ ] Left rail tool palette with the six tools as icon buttons
  (`@tabler/icons-react` if already in deps; else simple text glyphs).
  Active tool gets a Mantine `data-active` style.
- [ ] Top action bar with Play / Save / Undo / Redo / Export / Import /
  Rebuild / Hotkeys, in that visual order. Save shows a Mantine
  `Indicator` dot for dirty. Undo / Redo disable when stack empty.
- [ ] Tool hotkeys still work — bindings stay in `EditorManager`
  (handleKeyDown), the UI just calls back the same `onToolChange`.

## Story 16.3 — Context-sensitive inspector

- [ ] Single right-side `Inspector` component renders one of:
  `<TrackSettings>`, `<NodePanel>`, `<DecorationPanel>`,
  `<MountainStatsPanel>`, depending on a `selection` prop the
  EditorManager pushes in.
- [ ] Mountain brush settings render above the inspector when the
  Mountain tool is active (independent of selection).
- [ ] No more `querySelector` from EditorManager — push state via
  React props, EditorManager calls `chrome.update({ ... })` once
  per change and React handles the rest.

## Story 16.4 — Hotkey help modal in Mantine

- [ ] Replace the bespoke hotkey help DOM with Mantine `Modal`,
  organized into Tools / Selection / Layer / View / Other groups.
- [ ] Add Cmd+C / Cmd+V (mountains) and the Undo / Redo entries that
  the imperative version forgot.

## Story 16.5 — Delete the old EditorUI

- [ ] `src/editor/EditorUI.ts` is gone. The single source of editor
  chrome is React.
- [ ] `EditorUICallbacks` either stays as the props contract under a
  new name or its fields move into `EditorChromeApi` — caller code is
  identical either way.
- [ ] Build, typecheck, jest baseline all green. No new `any` types.

## Out of scope (intentional MVP cuts)

- Visual redesign of the layer panel (LayerPanel keeps its existing
  styling for this epic).
- Drag-and-drop reordering of any panels.
- Theming / dark-mode toggle (whatever Mantine theme the rest of the
  app uses is what we inherit).
- Replacing Canvas2D rendering with React — the canvas stays.
- Persisting panel layout (collapsed/expanded) across sessions.

## Findings reference

- `src/editor/EditorUI.ts` (entire file) — 900-line imperative source
  to replace.
- `src/ui/AppUI.tsx`, `src/ui/TrackManagerOverlay.tsx` — existing
  React/Mantine patterns to copy.
- `src/mode/EditorManager.ts` — every `editorUI.<method>` call site
  needs the same callback to keep firing after the swap.
