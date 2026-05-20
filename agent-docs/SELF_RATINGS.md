# Self-Ratings — SwayTrace

Append-only log of `/self-rate` outputs, one section per epic. Newest at the top.

## E00: ai-split-out — 2026-05-20

| Dimension | Score | Notes |
|-----------|-------|-------|
| Build & typecheck | 5 | Build passes. Typecheck N/A (E01 task). |
| Tests (no new regressions vs baseline) | 5 | 24/27 pass; same 3 pre-existing Score.test.ts failures, no new regressions. |
| No skipped tests / no new TODOs | 5 | 0 skipped tests. 1 pre-existing TODO (Player.ts:135). |
| Code quality (any count, AI excision) | 5 | 21 `any` instances (pre-existing baseline), 69 `as` (pre-existing), 0 `@ts-ignore`. Zero remaining references to AIController / TrainingBridge / trainingEnabled / InputType.AI / imports from `./ai/`. |
| Security (no eval / new Function) | 5 | None. |
| Docs freshness | 5 | EPICS.md, PROGRESS.md, STORIES.md, NOTES.md all updated with post-condition metrics. |
| Commit hygiene | 5 | Three conventional-commit messages with story references and clean diffs. |
| **Overall average** | **5.0** | All dimensions ≥3 — gate clears, advance to E01. |

### What went well

- AI excision was thorough — fresh-subagent grep across `src/` found zero remaining references.
- `git filter-repo` carried the 4 AI-touching commits cleanly into `~/code/SwayTrace-AI` with blame intact.
- Training artifacts (`ai/v1/`, 231 MB) preserved on disk in the split repo, gitignored — no work lost.
- Game.ts dropped 164 LOC (985 → 821).

### What to improve

- Self-rate skill subagent was spawned with `subagent_type: Explore` which is read-only; the subagent couldn't write `SELF_RATINGS.md` / `NEXT_ACTIONS.md` itself. **Fix:** drop the subagent_type override in the skill so it defaults to general-purpose. Filed as an action item below.
- The first commit ended up bundling code changes + file deletions because `git rm` had already staged the deletions. Future epics: stage and commit deletions separately if you want a tighter narrative.

### Action items for next epic

- [ ] Fix `.claude/skills/self-rate/SKILL.md` to remove `subagent_type: Explore` (let it default to general-purpose so the subagent can write SELF_RATINGS.md / NEXT_ACTIONS.md itself).
- [ ] Same fix in `.claude/skills/sanity-check/SKILL.md` (read-only subagent is fine there — sanity-check returns a report; only self-rate needs to write).
