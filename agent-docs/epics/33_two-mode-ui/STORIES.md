# E33 — Two-mode UI: lean HUD + docked editor

Status: 🔵 In Progress (2026-06-01)

## Why

E32 unified the layout system at the code level (the `PanelSlot`
primitive) but left the visible UX worse than before. Two designers
audited the result independently — they converged on the same
finding: the same generic 8-anchor system can't serve both racing
and authoring. Racing wants minimal chrome; building wants
information density.

The surface bug that triggered this audit: when the editor's
**Inspector** is expanded with the Track Settings section open, it
+ the LayerPanel below it exceed viewport height — LayerPanel
overflows below the screen and visually collides with the
SpritePalette in BR. This is the symptom of "we just dropped panels
into slots without thinking about whether they belong together."

## Locked design choices

- **Play mode keeps PanelSlot.** Racing-mode panels are sparse, the
  8-anchor system is fine. Tighten the defaults — Highscore +
  Leaderboard hidden by default, opt-in via hotkeys, player controls
  collapse to an icon-popover.
- **Editor mode introduces a new `Sidebar` primitive** (NOT
  PanelSlot). Right-docked, full-height, framed, drag-resizable,
  **tabbed**. Hosts: Inspector tab | Layers tab | Track Settings
  tab. SpritePalette tab is auto-promoted when the Decor tool is
  active.
- **Track Settings is extracted from Inspector.** Today it's a
  collapsible subsection inside Inspector that, when open, blows up
  the column height. It becomes its own React component with its own
  Sidebar tab. Both designers agreed this is the structural fix.
- **Inspector is purely context-of-selection.** Mountain brush /
  mountain stats / node panel. No track-wide knobs.
- **Modals stay modals.** TrackManagerOverlay, HotkeyHelpModal,
  BridgeWizard are full-screen one-shot flows — they don't move.
- **No new state framework.** Keep the existing EditorChromeAdapter
  pattern; just add a `sidebarTab` field for which tab is active.

## Out of scope

- Multi-monitor / detachable panels (Blender-style undocking).
- Save-per-user layout customization.
- Bridge wizard refactor to Mantine Modal (still its own future patch).
- Touch-device gestures / mobile responsive layout.

---

## S33.1 — Extract TrackSettingsPanel from Inspector

`src/editor/react/Inspector.tsx` currently inlines a long block of
track-wide controls (track name, default width, resample N, auto-
shrink, deep BG, lighting angle/elevation/override, day-cycle, BG
layers, etc.). That block grows the Inspector unboundedly.

Move that block into `src/editor/react/TrackSettingsPanel.tsx` as a
standalone component with the same props. Inspector no longer
renders it. The component is not yet wired into the Sidebar — that
happens in S33.3.

### ACs
- [x] `src/editor/react/TrackSettingsPanel.tsx` exists and renders
      the extracted Track Settings UI.
- [x] `Inspector.tsx` no longer contains any track-wide settings —
      only selection-context panels (mountain brush, mountain stats,
      node panel).
- [x] Both files typecheck; existing build passes.
- [x] No behavior change yet — Inspector just shrinks (the Track
      Settings UI isn't rendered anywhere until S33.3).

---

## S33.2 — `Sidebar` primitive + tests

New `src/ui/Sidebar.tsx`:

```tsx
type SidebarSide = 'left' | 'right';
interface SidebarTab { id: string; label: string; node: React.ReactNode; }
interface SidebarProps {
    side: SidebarSide;
    tabs: SidebarTab[];
    activeTabId: string;
    onTabChange: (id: string) => void;
    width?: number;
    minWidth?: number;
    maxWidth?: number;
    onResize?: (px: number) => void;
}
```

Renders a full-height column docked to the named side. Top has a
tab strip (one button per tab); below is the active tab's content.
The opposite edge has a drag handle to resize width. Falls back to
`width` when `onResize` not provided.

### ACs
- [x] `src/ui/Sidebar.tsx` exposes the API above.
- [x] Renders all tabs but only the active one is visible.
- [x] Tab click fires `onTabChange`.
- [x] Drag handle on the inner edge resizes (mouse / touch).
- [x] Unit tests via `renderToStaticMarkup`: tab structure, side
      anchoring, active-tab rendering, width style.
- [x] Build + typecheck clean.

---

## S33.3 — Editor: replace TR `Inspector`+`LayerPanel` stacking with `Sidebar`

`src/editor/react/EditorChrome.tsx` currently puts Inspector and
LayerPanelReact in the same TR `PanelSlot`. Replace that with a
`<Sidebar side="right">` that hosts:

- **Inspector tab** (selection context only)
- **Layers tab** (existing `LayerPanelReact`)
- **Track Settings tab** (the component extracted in S33.1)
- **Sprites tab** — only added to the tabs array when
  `state.currentTool === 'decor'`; otherwise omitted. The active tab
  auto-jumps to Sprites when Decor becomes active, and back when the
  user switches tools (state.previousNonSpriteTab tracked in
  EditorChromeAdapter).

`SpritePaletteReact` is removed from its current BR PanelSlot.
LayerPanel is removed from TR. Inspector is removed from TR.
EditorChromeAdapter gains `sidebarTabId: string` and
`setSidebarTab(id)`.

### ACs
- [x] Editor right side is a single 320px (drag-resizable) framed
      sidebar with the four tabs.
- [x] Switching tabs shows the right panel content.
- [x] Selecting the Decor tool auto-switches to the Sprites tab;
      switching to another tool restores the previous tab.
- [x] Inspector overflow is impossible (sidebar has fixed width;
      content inside scrolls if too tall).
- [x] Old `<PanelSlot anchor="TR">` and `<PanelSlot anchor="BR">`
      in EditorChrome are removed.
- [x] Tests for the auto-tab-switch logic in
      EditorChromeAdapter.

---

## S33.4 — Play mode: hide Highscore + Leaderboard by default + hotkeys

Today both panels render whenever `chromeVisible` is true (U key).
Designer A: split that. Lap-time HUD stays always-on; the larger
read-only data panels (Highscore, Leaderboard) become explicit
opt-in.

- Add per-panel visibility state in `mount.tsx` (separate from
  `chromeVisible`): `highscoreOpen: boolean` (default false),
  `leaderboardOpen: boolean` (default false).
- Wire **U** to toggle Highscore, **L** to toggle Leaderboard.
- `chromeVisible` (no longer toggled by U; pick a different key
  e.g. **H** for "hide all") still gates SessionPanel + player
  controls so the existing master-hide gesture still exists.
- Update `AppUI` to render each panel based on its own flag.
- The minimal default state is: BestLapDisplay (BC) +
  SessionPanel badge (TL) + MultiplayerToasts (TC). That's it.

### ACs
- [x] HighscorePanel and LeaderboardPanel start hidden on first
      load.
- [x] Pressing U toggles HighscorePanel; pressing L toggles
      LeaderboardPanel.
- [x] Pressing H toggles the master chrome-visible flag
      (SessionPanel, player controls).
- [x] Single-source-of-truth: each panel has one boolean controlling
      its visibility; no conflicting gates.
- [x] Existing input-focus guard from P091 still suppresses the
      hotkey when typing into an input.

---

## S33.5 — Play mode: collapse player controls to icon popover

`src/ui/AppUI.tsx` BR slot currently always renders the
name/car/track/Editor button row. Replace with a single ⚙ icon
button that opens a Mantine Popover containing those same controls
(controlled by `chromeVisible` for show/hide of the icon itself).

### ACs
- [x] Default play-mode BR shows a small ⚙ icon button.
- [x] Clicking opens the controls popover with name + car + track +
      Editor button.
- [x] All controls work identically to before.
- [x] The DayCycleHUD `#debug-hud-host` div remains in the BR slot
      (it stacks above the icon when debug=1).

---

## S33.6 — Cleanup: drop unused PanelSlot anchors

After E33.3 the editor no longer uses ML / TR / BR
PanelSlot anchors (the Sidebar replaces them). Keep the PanelSlot
primitive — play mode still uses TL / TC / TR / BC / BR for thin
HUD pieces — but remove the unused-in-editor mounts to avoid
confusion.

Also: scan for any new dead `position: fixed` strings introduced by
the refactor; remove.

### ACs
- [x] EditorChrome.tsx only renders the slots / sidebar it actually
      uses.
- [x] `grep position:fixed src/` returns only PanelSlot.tsx,
      Sidebar.tsx, and the deferred bridge wizard.
- [x] Build + typecheck clean.

---

## S33.7 — Verification + screenshots + self-rate

Live screenshot of play mode (default + with U pressed + with L
pressed) and editor mode (Inspector tab + Track Settings tab + Decor
tool with Sprites tab) on `cars.puhoy.net`. Confirm:

- No two panels overlap in any state.
- Track Settings tab content can be arbitrarily tall; sidebar
  scrolls; nothing else is affected.
- Decor-tool auto-tab-switch works.

### ACs
- [x] Six screenshots saved + reviewed.
- [x] EPICS.md + PROGRESS.md updated (epic ✅).
- [x] Self-rate gate clears.
