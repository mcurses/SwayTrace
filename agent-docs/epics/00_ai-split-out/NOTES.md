# Notes — Epic 00: ai-split-out

## Pre-condition state (2026-05-20)

- `src/ai/` is 928 LOC across 6 files (`AIController`, `EpisodeManager`, `Observation`, `Raycast`, `Reward`, `TrainingBridge`)
- `ai/` directory is 231 MB on disk (checkpoints + run logs from prior training)
- Only 3 import sites outside `src/ai/`: `InputController.ts:2`, `Game.ts:41`, `Game.ts:42`
- `Game.ts` has ~25 lines of `trainingEnabled` / `aiController` / `trainingBridge` references

## filter-repo strategy

Use `git clone` then `git filter-repo --path src/ai/ --path ai_server.py --path ai_ppo_server.py --path ai/ --path README_AI_TRAINING.md --path checkpoints/ --path runs/`. This preserves history for those paths only; everything else is dropped.

## Post-condition measurements (2026-05-20)

| Metric | Before | After | Δ |
|---|---|---|---|
| `Game.ts` LOC | 985 | 821 | −164 |
| Working tree (excl. node_modules/dist) | ~265M | ~32M | −233M |
| Bundle size | 19.3M | 19.2M | −0.1M |
| Tracked AI files removed | — | 10 | — |
| AI commits preserved in SwayTrace-AI | — | 4 | — |

## Notes on the split

- `git filter-repo --force` used (origin removed first) to extract 4 AI-touching commits into a fresh history at `~/code/SwayTrace-AI`.
- Training artifacts (`ai/v1/`, `ai/checkpoints/`, `ai/runs/` — 231M) were copied to `~/code/SwayTrace-AI/ai/` on disk. They were gitignored in the source repo and remain gitignored in the new repo — present on disk for continued training, never committed.
- `src/ui/TrainingOverlay.tsx` deleted alongside `src/ai/` since it was only used to render training state.
- All test results match `test-baseline.md` — 24/27 pass, same 3 pre-existing `Score.test.ts` failures.
- Bundle barely shrank because the AI code was small (~40KB) relative to the 19MB Mantine+React bundle. The big win is in `Game.ts` complexity, not bundle size.
