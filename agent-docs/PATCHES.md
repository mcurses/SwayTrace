# Patches — SwayTrace

Small, epicless changes tracked here. Created via `/patch <description>`.

| # | Description | Status | Commit |
|---|-------------|--------|--------|
| P001 | WorldRenderer imports REMOTE_INTERPOLATION_DELAY_MS instead of redeclaring | Done | 456d311 |
| P002 | LapCounter START_HYSTERESIS too tight for 120Hz physics (laps never registered) | Done | 574db41 |
| P003 | _superseded by P006 — see course correction in epics/07/NOTES.md_ | Superseded | — |
| P004 | _superseded by P007 (smaller scope) — see course correction in epics/07/NOTES.md_ | Superseded | — |
| P005 | E07 follow-up: deep-parallax region renderer + asset pipeline + editor deep-bg toggle | Backlog | — |
| P006 | E07: per-node `layer` field on BezierNode + chunked BoundsGenerator that emits one region per contiguous layer run + auto-derived layer transitions at seams. Editor: layer selector in node-properties panel. (Primary path to 2.5D authoring; replaces the "+ Region" approach in P003.) | Backlog | — |
| P007 | E07: seam-override panel — when a node is a layer-change seam, show editable `kind` (ramp / portal) and `launchZVelocity` for the auto-transition. Replaces the much larger "polygon-paint" tool that P004 envisioned. | Backlog | — |
