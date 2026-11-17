# E64 — Notes

## Before starting

- Scaffolded from stage 6 of `agent-docs/findings/review-2026-11.md`, the last stage of the plan. Kept to
  five stories on purpose: share the look, do not redesign it.

## Survey at epic start (2026-11-17)

- **Providers.** Two Mantine providers, both `forceColorScheme="dark"` and neither with a theme: the menu's
  in `src/ui/mount.tsx`, the editor's in `src/editor/react/EditorChromeAdapter.tsx`. So Mantine's grey
  dark palette, 4 px default radius, blue primary everywhere Mantine draws.
- **Hand-styled cards over the game**, each with its own literals: the first-run card (`ControlsCard`,
  blue-black 16,18,24 at 0.92, radius 10, its own blue `#2f7df6`), the lap result and lap prompt
  (`LapGoal`, 14,15,20 at 0.82, radius 10), race standings and results (`RaceHUD`, plain black at 0.6
  and 10,10,14 at 0.92, radius 8 and 12, no border), the leaderboard (black 0.6, radius 6), toasts
  (black 0.65, radius 6, green-tinted text), the offline banner (red, radius 6).
- **Editor panels** (`EditorChrome`, `Inspector`, `LayerPanelReact`, `SpritePaletteReact`,
  `TrackIssuesList`) and the old `Sidebar` repeat `rgba(20, 22, 28, 0.92)`; `ModelImportModal` paints
  its dialog `#14161c`.
- **Pills.** Mantine `Badge` with a colour picked per place: track cards (YOURS blue filled, BUILT-IN
  gray filled, DRIVING NOW green light), community cards (COMMUNITY grape filled, size sm), garage
  (DRIVING blue filled, room rule yellow), room state (green/gray filled, three places), upload status,
  mod. Same meaning, different look: "driving now" is green light on a track and blue filled on a car.
- **Fonts.** Orbitron is the display font, but it is **not bundled**: `src/index.html` loads it from
  Google Fonts. Used by the first-run card title, the lap prompt and result, the best-lap number, the
  touch buttons and the portrait hint. Elsewhere: race clock, countdown and results in `monospace`,
  toasts and leaderboard in `monospace`, the dead `LapHUD`/`BoostBar` components (imported nowhere) in
  Arial. Canvas: score popups (`PopupRenderer`) in `bold 28px sans-serif`, built per popup per frame;
  editor canvas labels in monospace/sans-serif (tool text, left alone); checkpoint ids in Arial (debug).
- **Keyboard.** Track cards play on a click on the picture (a `div`, not focusable); community cards
  and car cards are clickable `Card`s (not focusable). The first-run card's "Got it" is a real button.
- Seen in the baseline screenshots: the garage's "grip" bar is empty for every car (it reads
  `turnRate` as a number, but `turnRate` is `{ drifting, gripping }` in `cars.json`). Not a look issue;
  left for the owner (which number "grip" should show is a choice).

## S64.1 — one dark theme for cards and pills (2026-11-17)

- `src/ui/theme.ts` holds the tokens (card and panel surfaces, dialog body, border, radius 8, shadow,
  text, dim text, accent, gold/good/bad for lap times, alert red, the focus-ring class) and `appTheme`:
  Mantine's dark palette with a slight blue tint (so Mantine's menu and dialogs are the same family as
  the panels over the game), radius `md` (8 px) by default, light round badges, cards bordered on the
  card surface. Both providers use `appTheme`.
- `Pill` (`src/ui/components/Pill.tsx`) is the only pill: the caller names a tone (neutral, accent, good,
  warn, danger, community), never a colour. "Driving now" on a track and "driving" on a car are both
  `good`; room state is `good`/`neutral` in all three places; COMMUNITY is `community`. A test reads every
  file under `src/ui` and `src/editor/react` and fails if a `<Badge` appears outside `Pill`.
- The first-run card, lap result and lap prompt, race standings and results, leaderboard, toasts and the
  offline banner take surface, border, radius, shadow and text colour from the tokens. Editor panels and
  the model-import dialog use `tokens.panelBg` / `tokens.dialogBg` instead of their copies of the literal.
- No layout changed. Inner dividers in the editor (`#444` lines) and the touch controls' own look were
  left alone.

## S64.2 — one display font (2026-11-17)

- `src/ui/fonts.ts` names the display font once: Orbitron, falling back to SF Mono / Menlo / Consolas /
  monospace. It has no imports, so the canvas renderer can use it without pulling in React. `theme.ts`
  re-exports it and makes it Mantine's headings font.
- Now in the display font: the best-lap number, the lap prompt and lap result, the race countdown, GO!,
  race clock and the RESULTS heading (they were plain `monospace`), the first-run card title, the touch
  buttons, the portrait hint, and the titles of track, community and car cards (Mantine `ff="heading"`).
  Body text, the standings rows, leaderboard and toasts keep their own font (the editor toast's
  `monospace` is what probe 44 reads to find toasts).
- Canvas: the checkpoint time popups were `bold 28px sans-serif` built per popup per frame; they now set
  `ctx.font = POPUP_FONT`, a string built once at module load from the display font. The race clock's
  CSS font string is likewise a module constant.
- **Not bundled.** Orbitron still comes from Google Fonts through the existing `<link>` in
  `src/index.html`; no copy of the font is in the repo or in `node_modules`. The brief allowed the font
  only if it was local, so nothing new was added and the link was left as it was; offline the stack
  falls back to the system monospace. Bundling the OFL font file is an owner decision.
- A test fails if any file under `src/ui` or `src/render` other than `fonts.ts` names Orbitron.

## S64.3 — cards can be reached and used with the keyboard (2026-11-17)

- `src/ui/cardActivation.ts` gives a clickable card `role="button"`, `tabIndex`, an `aria-label`, Mantine's
  focus-ring class (the theme's `focusRing: 'auto'`, so the ring shows for keyboard focus, not for mouse
  clicks), and an Enter/Space handler. Keys pressed on an inner control are left to that control, so Enter
  on a card's menu button or on Report does not also play or download.
- Track cards: the picture is the play target (Tab, Enter/Space plays); the "…" menu after it is still its
  own button. Community cards: the whole card downloads and drives; Report stays its own button. Car
  cards: Enter/Space picks the car, `aria-pressed` says which one is chosen; under a room rule the cards
  are `aria-disabled` and out of the Tab order. The first-run card's "Got it" button now shows the ring.
- The community card and the car card moved out of `TrackManagerOverlay` and `GarageSection` into
  `CommunityCard.tsx` and `CarCard.tsx` so their markup can be unit-tested; behaviour is unchanged apart
  from the keyboard props. The car's "locked by the room rule" tooltip moved inside `CarCard` (Mantine's
  tooltip needs its child to take a ref). The S63.9 report test now looks for Report in `CommunityCard`.
- No change in `src/input`: the game has no Enter hotkey, and Space on a menu button already reached the
  game's key listener before this epic (it is released on key-up), so nothing new happens there.

## S64.4 — two leftovers (2026-11-17)

- The menu now announces itself: `MainMenu` emits `ui:menuOpenChanged { open }` (a new typed event on
  `GameEventBus`) whenever it opens or closes, however it was opened (Esc, the menu button, a deep link).
  The "How to drive" card listens and hides while the menu is open; it comes back on close unless it was
  dismissed. The rule is one pure function, `controlsCardVisible`, unit-tested. UI state only; no session
  data, so `GameState` is untouched.
- Wording: the crossing hint says "Select the points of the piece…", the bridge wizard's toast says
  "select 2+ points first", and the hotkey help says "needs 2+ points", like "Place at least three points"
  elsewhere in the editor. Probe 44 looks for "select 2+", which still matches.
- Left as briefed: the editor action bar wrapping at 1600 px and the crossing hint's position.

## S64.5 — the look checked in the browser (2026-11-17)

- New probe `scripts/probes/45-visual-consistency.mjs` (`node scripts/visual-probe.mjs 45-visual-consistency`),
  14/14 checks pass. Screenshots in `agent-docs/visual-probes/visual-consistency/`: the first-run card (01),
  the menu's Play, Tracks and Garage tabs (02, 03, 05), the community list (04), a focused track card (06),
  a focused car card and the picked car (07, 08), the HUD while driving (09), a lap result (10), the editor's
  new-track dialog, the editor and its publish dialog (11 to 13).
- It tabs to a track card, checks it is a focused button with a visible ring, presses Enter and sees that
  track become the one being driven; it does the same with Space on a car card. It also checks the
  first-run card hides while the menu is open and comes back after.
- Found in the browser and fixed: the track card clips its edge, so the focus ring on its picture showed
  only as a thin line at the bottom. The ring is now drawn 3 px inside the picture (`outlineOffset: -3`),
  covered by the keyboard-cards test.
- Probes `39-playtest-journey` (6/6), `41-editor-keys` (4/4) and `44-editor-journey` (31/31) still pass;
  their re-taken screenshots were reverted, not committed.
- No new unit test for the probe itself; the ring fix has one.
- Left on purpose: dialog and modal titles ("SwayTrace", "Bridge Wizard", "Publish to the community") stay
  in the UI font; the bridge wizard's subtitle still says "(3 nodes)" while its toast says points; the
  editor action bar wrapping at 1600 px and the crossing hint's position are untouched.
