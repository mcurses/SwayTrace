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
