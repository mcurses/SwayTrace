# E61 — Notes

- 2026-11-17: scaffolded from stage 3 of the 2026-11 review. Owner decisions (WASD, boost key,
  four-arrows cheat) are untouched; the controls card shows the bindings as they are.
- The recorded traces in `logs/*.json` are pose traces, not input traces, so they cannot pin the
  car path. The guard rail for this epic is a scripted-input golden test through `Car.update` and
  `Player.updateBoost`. It does not cover wall collision; nothing in this epic touches collision.

## S61.2 / S61.3 as built (2026-11-17)

- Controls card: `src/ui/controlsCard.ts` (rows from `DEFAULT_BINDINGS`, seen flag in localStorage
  `swaytrace.controlsSeen.v1`) and `src/ui/components/ControlsCard.tsx`. Boost has no key on the card
  because `Player.updateBoost` fires it on its own; the dead W binding is an owner decision and untouched.
- Found on the way: `MainMenu` compared the numeric `Mode` enum as text, so Esc never opened the menu
  again after one editor visit. Fixed through `src/ui/uiMode.ts`.
- Guard rail: `src/runtime/__tests__/drivingFeel.golden.test.ts` drives 12 s of scripted input through
  `GameLoopDriver.step` for three cars and compares every step with `drivingFeel.golden.json`, recorded
  before the loop was touched. Same path with and without a connection. No walls, no layer changes in it.
- Offline: the two `net.connected` gates in `GameLoopDriver` (simulation, render) are gone; sends were
  already gated one by one. `network:connected` now comes from the socket's own open, so a first connect
  that needs retries clears the notice. Laps driven offline are timed and kept locally, not announced.
- Browser proof: `scripts/probes/42-first-five-minutes.mjs` (first visit, no server, drop mid-drive).
