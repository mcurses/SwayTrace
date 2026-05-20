# Notes — Epic 00: ai-split-out

## Pre-condition state (2026-05-20)

- `src/ai/` is 928 LOC across 6 files (`AIController`, `EpisodeManager`, `Observation`, `Raycast`, `Reward`, `TrainingBridge`)
- `ai/` directory is 231 MB on disk (checkpoints + run logs from prior training)
- Only 3 import sites outside `src/ai/`: `InputController.ts:2`, `Game.ts:41`, `Game.ts:42`
- `Game.ts` has ~25 lines of `trainingEnabled` / `aiController` / `trainingBridge` references

## filter-repo strategy

Use `git clone` then `git filter-repo --path src/ai/ --path ai_server.py --path ai_ppo_server.py --path ai/ --path README_AI_TRAINING.md --path checkpoints/ --path runs/`. This preserves history for those paths only; everything else is dropped.

## Post-condition measurements to record

- SwayTrace working-tree size (pre vs post)
- Bundle size (pre vs post)
- Game.ts line count (pre vs post)
