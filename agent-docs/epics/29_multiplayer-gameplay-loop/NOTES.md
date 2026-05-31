# Epic 29 — notes

## Audit findings driving the scope

From the sync-surface audit (2026-05-31):

| Element | Status | Bug it causes |
|---------|--------|---------------|
| `trackId` on the wire | MISSING | Player A on track1, B on track2 — both connected to the same WS — see each other's cars phasing through the wrong geometry |
| `carType` on the wire | MISSING | All remote cars render as `CarData.types[0]` regardless of selection |
| Lap-finish broadcast | MISSING | Each client decides locally who finished a lap; no shared notification |
| `boosting` flag | MISSING | Opponent accelerates from collectible pickup with no visual cue |
| Leaderboard endpoint | MISSING | Server stores per-session bests but never aggregates |
| Disconnect cleanup | PARTIAL | `onRemove` fires, player removed from map, but trail pixels stay baked in TiledCanvas (out of scope to remove) |

## Why we're not server-authoritative for laps

Quick win first: broadcast finish events so the UI feels coherent. A
true server-authoritative LapCounter that revalidates client-claimed
crossings is a real anti-cheat feature with its own design space
(checkpoint validation, speed/teleport detection). That's a separate
epic.

## Why the proto stays a single PlayerState message

The existing wire format is one big PlayerState broadcast at ~30 Hz.
Adding `LapFinish[]` and a `boosting` flag follows the same pattern as
the existing `bursts`, `stamps`, `collectibleBursts` arrays — server
buffers per tick, attaches to the next broadcast. No new message kinds
needed. Keeps the codepath simple.

## Trail cleanup punted

`TiledCanvas` accumulates trail stamps as alpha pixels — they're not
keyed by playerId after they land. Cleaning up requires re-baking the
whole layer canvas from a per-player stamp history we don't currently
keep. Decided this is outside the gameplay loop work; if it becomes
visible enough, file as a follow-up patch with the per-player history.

## Probe constraint

The visual-probe harness today launches ONE Playwright `page`. The
multiplayer probe needs two pages on the same browserContext (or two
contexts) to simulate two clients. We'll either extend the harness or
launch a second page inside the probe's `run()`.

## Test posture

- New jest tests for `SessionStore.topLapsForTrack`
- No new tests for the proto changes (covered by the integration probe)
- Existing 273-pass / 3-baseline-fail must hold
