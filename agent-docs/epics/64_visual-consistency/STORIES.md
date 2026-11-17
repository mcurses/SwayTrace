# E64 — Visual consistency

**Goal:** strangers can play without effort and the game looks like one product: cards and pills look
the same wherever they appear, the HUD and the results speak in one display font, and every card can
be reached and used with the keyboard.

## Current state

From stage 6 of the 2026-11 review (`agent-docs/findings/review-2026-11.md`): "One dark theme for
cards and pills, one display font for HUD and results, keyboard-reachable cards". The survey of where
colours, borders, radii, pills and fonts live today is in `NOTES.md`.

## Findings Reference

- `agent-docs/findings/review-2026-11.md` (stage 6)
- `src/ui/mount.tsx`, `src/editor/react/EditorChromeAdapter.tsx` (the two Mantine providers)
- `src/ui/components/*` (cards, HUD, results, toasts), `src/ui/TrackManagerOverlay.tsx`
- `src/render/PopupRenderer.ts` (canvas-drawn HUD text)

## Non-Goals

- No layout redesign; no new components beyond what sharing the look needs.
- No change to driving: physics, game loop, collision, input mapping, boost. The driving golden test
  stays green and is never regenerated.
- No new dependencies, no network fonts added, no storage or server changes.
- The editor action bar wrapping at 1600 px and the crossing hint's position need a layout decision by
  the owner and stay as they are.

## Stories

### S64.1 — One dark theme for cards and pills

**ACs:**
- [x] One theme module holds the tokens (surface, border, radius, text, accent, focus ring, pill
      variants) and the Mantine theme built from them; the menu's and the editor's providers both use it.
- [x] Track cards, community cards, car cards, the first-run card, the lap result, the race results and
      standings, the toasts and the leaderboard take their surface, border and radius from the tokens.
- [x] Every pill (yours, built-in, driving now, community, room state, mod) comes from one pill helper,
      so the same kind of pill looks the same in every place.

### S64.2 — One display font for HUD and results

**ACs:**
- [ ] One display-font constant; HUD numbers (best lap, race clock, countdown), lap and race result
      headings, card titles and the first-run card's title use it; body text keeps the UI font.
- [ ] Canvas-drawn HUD text (score popups) uses the same constant, with its font string built once,
      not per frame.

### S64.3 — Cards can be reached and used with the keyboard

**ACs:**
- [ ] Track cards, community cards and car cards are reachable with Tab, show the theme's focus ring,
      and run their main action on Enter and Space; the per-card menu and Report stay reachable.
- [ ] The first-run card's button shows the same focus ring.
- [ ] Unit tests check the markup (role, tabIndex, aria-label) of each kind of card.

### S64.4 — Two leftovers from the editor browser check

**ACs:**
- [ ] The first-visit "How to drive" card is hidden while the menu is open and comes back when it closes
      (if it was not dismissed).
- [ ] The crossing hint and the bridge wizard's message say "points", like the rest of the editor.

### S64.5 — The look is checked in the browser

**ACs:**
- [ ] A browser probe screenshots the first-run card, every menu tab, the track manager, the community
      list, the garage, the HUD while driving, a lap result and the editor with a dialog open.
- [ ] It tabs to a track card, finds it focused, presses Enter and sees the track start.
- [ ] Probes `39-playtest-journey`, `41-editor-keys` and `44-editor-journey` still pass.
