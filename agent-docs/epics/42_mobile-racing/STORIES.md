# E42 — Mobile Racing

**Goal:** make SwayTrace playable end-to-end on a phone in landscape: tap the link → land in race mode → drive with a virtual joystick + gas/brake → host or join multiplayer rooms → switch tracks. **Editor is out of scope.**

## Jobs To Be Done

Driven by "what is the phone user trying to accomplish in the moment?"

1. **JTBD-1 — Land and race fast.** Open the link on my phone, land in landscape race mode, no zooming or scrolling, controls visible.
2. **JTBD-2 — Steer + accelerate with my thumbs.** Drive with one thumb steering, the other handling gas/brake — without the joystick fighting the page.
3. **JTBD-3 — See HUD without my fingers covering it.** Lap time, mini-map, leaderboard, toasts stay outside the thumb zones.
4. **JTBD-4 — Multiplayer with a few taps.** Host or join a room from a touch-friendly UI; no tiny buttons or stacked overlays.
5. **JTBD-5 — Browse + pick a track on a small screen.** Track manager reflows for a phone-sized landscape; targets ≥ 44 px tall.
6. **JTBD-6 — Stay immersed.** Fullscreen + landscape lock so notifications and rotation don't kick me out. Portrait orientation shows a rotate-device hint instead of broken UI.
7. **JTBD-7 — Feel responsive.** 60Hz physics + render survive on a mid-range phone; tunable perf flag for low-end devices.

## Non-Goals (this epic)

- Editor / authoring on touch (separate epic later)
- Tilt steering (devicemotion) — keep simple v0; can revisit
- iOS PWA install flow polish (manifest + icons are nice-to-have, not core)
- Haptics — defer unless trivial

## Stories

### S42.1 — Mobile detection + viewport / PWA meta tags

**Findings Reference:** index.html only sets baseline `viewport`. No PWA tags. No touch detection module.

**ACs:**
- [x] New module `src/runtime/MobileEnv.ts` exposes `isTouchDevice()` and `isCoarsePointer()` using `matchMedia('(pointer: coarse)')` + `navigator.maxTouchPoints`. Cached on first call.
- [x] `?mobile=1` URL flag forces touch mode (for desktop testing in DevTools).
- [x] `index.html` adds `apple-mobile-web-app-capable=yes`, `apple-mobile-web-app-status-bar-style=black-translucent`, `theme-color`, `viewport-fit=cover`. Keep existing viewport line; just add fields.
- [x] Unit test: with `pointer: coarse` mocked, `isTouchDevice()` returns true; default returns false. `?mobile=1` overrides.

### S42.2 — Analog input pipeline (keyboard compatibility preserved)

**Findings Reference:** `InputController.getActions()` returns 6 booleans; `Car.handleInput` reads `keys['ArrowUp']`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Space` as digital.

**ACs:**
- [x] `InputController` gains `setAnalog({ steer, throttle, brake, handbrake })` (numbers, clamped) and `getAnalog()`.
- [x] `GameLoopDriver` reads analog values; if any non-zero, prefer them over keyboard-derived keys. Falls back to keyboard otherwise. (Routes via `mergeActionsToKeys` in `getCompatKeysFromActions`, no GameLoopDriver change needed.)
- [x] `Car.handleInput` accepts numeric magnitudes via the existing `keys[ArrowUp/Down/Left/Right]` dict; boolean inputs coerce to 1 so keyboard physics is unchanged. Verified by tests.
- [x] Unit test: keyboard-only path produces unchanged ArrowUp/Down/Left/Right=1 behaviour (same magnitudes as legacy boolean path).
- [x] Unit test: analog steer=0.5 produces ArrowRight = 0.5, ArrowLeft = 0 — half the magnitude of keyboard RIGHT.

### S42.3 — Virtual joystick + gas/brake buttons (TouchControls overlay)

**Findings Reference:** No touch components exist. PanelSlot 8-anchor available. Pointer events used by Sidebar drag.

**ACs:**
- [x] New pure module `src/runtime/touch/joystickMath.ts`: given `(originX, originY, currentX, currentY, maxRadius)` returns `{ x: -1..+1, y: -1..+1, magnitude: 0..1 }`. Unit-tested for centered, edge, beyond-max (clamp), exact diagonal, and full-left cases + dead-zone rescale.
- [x] New React component `src/ui/components/TouchControls.tsx`:
  - Left half: pointerdown anywhere spawns a floating joystick base (radius 60px) + stick (radius 28px) at the touch point. Drag moves the stick, clamped to radius. Pointerup recenters and hides until next touch.
  - Right side: three buttons (GAS, BRAKE, HANDBRAKE). GAS / BRAKE are 110 px round, HANDBRAKE 64 px. Tap-and-hold = active; release = inactive.
  - Outputs feed into `InputController.setAnalog({ steer: joystick.x, throttle: gas ? 1 : 0, brake: brake ? 1 : 0, handbrake: handbrake ? 1 : 0 })` via React effect on input change.
- [x] Mounts only when `isTouchDevice()` is true (or `?mobile=1`). Wired through `MountDeps.inputController`.
- [x] Pointer events use `touch-action: none` on every interactive surface.
- [x] Math fully covered by 10 unit tests on `joystickMath` (the component calls computeJoystick + applyDeadZone identically). Component-level pointer-event simulation deferred — adding react-testing-library is a dep bump out of scope; manual verification on dev server documented in NOTES.

### S42.4 — Mobile play-mode HUD layout

**Findings Reference:** `AppUI.tsx` and `mount.tsx:92` mount play HUD components in PanelSlot anchors. No mobile branch today.

**ACs:**
- [x] On touch devices, `AppUI` re-anchors:
  - MiniMap → top-right (Game.ts checks `isTouchDevice()` at construction and resize)
  - BestLapDisplay → top-center (PanelSlot anchor TC)
  - MultiplayerToasts → top-center, below BestLap
  - Leaderboard → drawer
  - SessionPanel → drawer
  - PlayerControlsButton / Gear → drawer
- [x] A single "menu" floating hamburger button (top-left, 48 px) toggles a slide-up drawer containing SessionPanel / Leaderboard / PlayerControlsButton.
- [x] Debug HUD (jitter, perf) hidden on mobile by default — existing `?debug=1` gate continues to honour the override (no change required: the BR DayCycleHUD host is only rendered in the desktop branch).
- [x] Drawer + hamburger respect `env(safe-area-inset-*)` (insets used in the slide-up sheet and the button position).

### S42.5 — Touch-friendly host / join / track-pick

**Findings Reference:** `SessionPanel.tsx` (207 lines), `TrackManagerOverlay.tsx` (927 lines), `LeaderboardPanel.tsx` (72 lines).

**ACs:**
- [x] On touch devices, SessionPanel uses Mantine size="md" (≥ 44 px height) for every Button / TextInput / Badge, full-width target button, full-width popover dropdown, ScrollArea height bumped to 240 px, public-room rows have `minHeight: 44`.
- [x] On touch devices, TrackManagerOverlay becomes `fullScreen` so the existing tab bar + list reflow to fill the viewport (Mantine handles the DataTable + Tabs layout internally — no further redesign needed for MVP).
- [x] LeaderboardPanel uses larger font (15 px monospace, was 12 px), row `minHeight: 44`, and full-width container on mobile.
- [x] No behavior change for desktop (every change is gated behind `isTouchDevice()`; desktop branches keep their original sizes).

### S42.6 — Fullscreen + landscape lock + rotate-device hint

**Findings Reference:** F key already calls `requestFullscreen` (Game.ts ~line 398). No orientation lock.

**ACs:**
- [x] On the first pointerdown on any TouchControls surface, `enterImmersive()` requests `document.documentElement.requestFullscreen()` and best-effort `screen.orientation.lock('landscape')`. Both wrapped in try/catch; failures silent. (`src/runtime/touch/enterImmersive.ts`)
- [x] `<PortraitHint />` overlay shows when `window.matchMedia('(orientation: portrait)')` matches AND `isTouchDevice()`. Listens to the matchMedia `change` event so it appears / hides live as the player rotates.
- [x] Hint has a "play anyway" button (48 px min-height) that dismisses for the session.

### S42.7 — Mobile QA + perf flag + smoke test

**Findings Reference:** No existing mobile-specific perf knob.

**ACs:**
- [x] `?mobile-perf=low` URL flag sets a LOW_PERF boolean (`src/runtime/PerfFlags.ts`); when true, skip lighting bake (TrackLifecycle.ts) and skip street-lamp shadows (StreetLampRenderer.drawStreetLampShadows). Effects documented in NOTES.md. Trail-spawn-rate halving deferred (effect already small per perf reports).
- [x] Smoke-test recipe in NOTES.md (Chrome DevTools device mode + `?mobile=1`) with a 14-item checklist covering hamburger, minimap position, joystick, all three buttons, fullscreen trigger, drawer, portrait hint, and perf flag.
- [x] No probe added — checklist suffices for MVP. 4 unit tests on `isLowPerfMobile()`.
- [x] Tombstone via PROGRESS.md "what's mobile-ready" entry (editor still desktop-only per epic scope).

## Estimates

Per global `estimate-calibration.md` (give two numbers, MVP + polish):

- **MVP** (S42.1 – S42.4 + minimal S42.7 perf flag): touch-driving works, HUD doesn't block thumbs, runs in landscape.
- **Polish-complete** (all 7 stories, host/join/track-pick redesigned, orientation hint, perf flag tested): everything in the JTBD list above.

Estimate ranges captured in `/Users/max/code/agent-docs/estimate-log.md` at start of TDD loop.
