# E42 — mobile-racing — Implementation Notes

## Research summary (2026-06-04)

### Existing architecture (from Explore survey)

- **Input** — `InputController` (src/InputController.ts) → `getActions()` returns 6 booleans → `GameLoopDriver` converts to `{ ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Space }` keys dict → `Car.update(keys, dt)` reads digital boolean flags. Steering: `keys['ArrowLeft']` / `keys['ArrowRight']` apply `±turnRate * dt`. Throttle/brake: `keys['ArrowUp']` / `keys['ArrowDown']` apply `±engineForce`.
- **Zero existing touch support**. Sidebar uses pointer events for drag, but nothing in input chain.
- **PanelSlot** (8-anchor primitive, E32) — perfect re-anchor target for mobile.
- **Canvas resize** already live on `window.resize`.
- **F key fullscreen** exists (Game.ts ~line 398).
- **Index.html** has `<meta name="viewport" content="width=device-width, initial-scale=1.0">` only; no PWA tags.

### Mobile-racing UX conventions (industry / web)

- **Virtual joystick** for steering — left thumb. "Floating" (spawns at touch point) is preferred over fixed-position; reduces thumb travel and lets the player place their thumb naturally.
- **Gas + brake** as discrete buttons (right thumb) — better than a second joystick for racing; gives clear binary feedback.
- **Touch targets ≥ 44 × 44 px** (iOS HIG) / **48 × 48 dp** (Material). For finger-heavy controls like gas/brake, **96 px** is comfortable.
- **`touch-action: none`** on overlay roots prevents browser scroll/zoom interference.
- **`pointer-events: none`** on PanelSlot outer + `auto` on child = good current pattern; preserves for mobile.
- **`env(safe-area-inset-*)`** in CSS handles iOS notch / home indicator. Required for iPhone X+ landscape.
- **`screen.orientation.lock('landscape')`** is async, requires fullscreen on most browsers, and may fail silently on iOS Safari — wrap in try/catch.
- **Fullscreen API:** request on user gesture only.

### Library choice

- **No external joystick library** (e.g. nipplejs) — adds ~5 KB and a dependency we don't need. Native PointerEvents + a pure math module are enough. Math is well-known: vector from origin to current, clamp to max radius, normalize.

## Design decisions

- **Single source of truth for "mobile":** `MobileEnv.isTouchDevice()` cached on first call. Override via `?mobile=1`.
- **Analog input is the right abstraction:** keyboard maps to ±1 / 0..1, joystick maps to continuous. Refactor the LAST mile (Car.handleInput or just-above) — don't rewrite InputController internals.
- **Drawer for menus:** rather than re-style each panel individually, hide them off-screen and slide them in via a single drawer. SessionPanel / Leaderboard / TrackManager all become drawer pages.
- **Portrait hint over portrait support:** mobile racing UX strongly benefits from landscape; supporting portrait is a different design exercise we defer.

## Risks

- **InputController refactor** could regress desktop play if not careful. Mitigation: unit test that keyboard path produces identical physics output over N frames.
- **TrackManagerOverlay (927 lines)** is a big touch-redesign target. Mitigation: keep desktop layout intact; gate mobile layout behind `isTouchDevice()`.
- **Mobile perf unknown** without a real device. Mitigation: `?mobile-perf=low` flag, document manual smoke-test recipe.
- **iOS Safari fullscreen** is restricted; orientation lock may need PWA-installed mode. Mitigation: graceful failure, portrait hint as backup.

## Out-of-scope follow-ups

- Tilt steering (devicemotion API) — could be a future patch.
- Haptic feedback (`navigator.vibrate`) — easy add post-MVP if user wants.
- PWA install + manifest + icons — adds polish but not required to play.
- Touch editor mode — separate epic.

## Story status

| Story | Status | Notes |
|-------|--------|-------|
| 42.1 | Not Started | |
| 42.2 | Not Started | |
| 42.3 | Not Started | |
| 42.4 | Not Started | |
| 42.5 | Not Started | |
| 42.6 | Not Started | |
| 42.7 | Not Started | |
