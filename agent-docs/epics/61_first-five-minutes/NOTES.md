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

## S61.4 / S61.5 as built

- **Solo goal (S61.4):** `src/ui/soloGoal.ts` holds the words and formats; `LapGoal.tsx` shows the prompt until
  a lap time exists and each finished lap for 4 s (gold on a best lap). The loop announces laps as
  `lap:finished` on the event bus; the existing near-car delta popup is untouched. Hidden during a room race.
- **Failure reasons (S61.5):** `src/net/failureReason.ts` turns status + server `reason` into a sentence.
  `SessionClient.lastError` (host / join / start race) and `roomListError` carry it; a success clears it.
- **Invite:** `copyInvite` in `src/ui/sessionMessages.ts`; the panel always shows the link in a read-only field
  after the click, with "copied" or "copy this link" above it.
- **Track browser:** `listSharedTracksResult` tells empty from unreachable; `listSharedTracks` stays as a wrapper.
  The "Found N community track(s)" toast is gone (the count is already in the tab).
- **Publishing on host:** nothing is shared without a yes. `TrackLifecycle.localTrackToPublish()` says whether
  the current track only exists in this browser; `hostPublishQuestion` picks the question. Signed out, the
  upload call is skipped (no 401) and the host is told friends cannot load the track. The yes is remembered
  for the page session (`publishConsent`), so a host who later switches to another unshared track still
  shares it; without a yes the switch posts a room notice instead of publishing.
- **Not done here:** an inline sign-in button inside the question (the text points to the Garage tab); that
  belongs with the editor's publish flow in the editor epic.
- Probe 42 section F5 covers all four in a browser; screenshots `5-*.png`.

## S61.6 as built

- `TouchControls.tsx` draws a dashed resting stick labelled "Steer" bottom-right while no touch is active. It is
  visual only (`pointer-events: none`): the steering zone, the floating anchor and the analog values are
  unchanged, so input mapping is untouched. After the first steer it fades and drops the label.
- Probe 42 check F6 (phone view); jest `touchControlsRest.test.tsx`.
