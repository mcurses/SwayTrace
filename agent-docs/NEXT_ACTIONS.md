# Next Actions

Updated after E07 fresh audit (2026-05-21).

**Source epic:** E07: layered-tracks (complete)

## Gate Status

✅ **E07 passes all gates.** All stories shipped, tests pass, architecture clean. Recommend proceed to next epic or sanity-check batch.

## Immediate

- Run `/sanity-check` on E07 if desired, else proceed to E06 or next feature epic.
- E06 (full-strict) is prerequisite for ship.

## Backlog (future patches, not blocking)

- **P003**: "+ Region" button (deferred from 7.2). Add independent region at chosen layer. 1–2 hours.
- **P004**: Polygon-paint tool (deferred from 7.3). Manual transition authoring. 2–3 hours.
- **P005**: Per-region deep-background granularity (deferred from 7.7). 1–2 hours.
- **P006** (future): Seam visualization (icons on layer-change nodes). Minor polish.

## Next Epics

- **E06 (full-strict)**: Finish three deferred TS flags. Prerequisite for ship.
- **E08 (car-physics-tune)**: Refine jump gravity, landing damping. Depends on E07.
- **E09 (multiplayer-layer-sync)**: Remote player layer interpolation. Depends on E07.
