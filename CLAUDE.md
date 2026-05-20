# SwayTrace — Agent Instructions

## No wild edits

Every change goes through `/patch <description>` (one-off) or `/epic-start <epic>` (substantial work). No direct edits during conversation — they bypass the build+test gate and PATCHES.md tracking.

## Stack

- Client: TypeScript + Canvas2D + React/Mantine UI, bundled with webpack
- Server: Node + `ws` + protobuf (`server.ts`), listens on :3000 path `/ws`
- Tests: Jest

## Build & Test

```bash
npm run build       # webpack
npm test            # jest
npm run typecheck   # tsc --noEmit (added in E01)
npm run lint        # eslint (added in E01)
npm run serve       # webpack dev server on :9000
npx ts-node server.ts   # game server on :3000
```

## Code Conventions

- TypeScript strict (enforced from E01 onwards)
- No `eval()` or `new Function()`
- No `console.log` in hot paths (game loop, network message handlers, render)
- Don't loosen tsconfig flags to silence errors

## Commit Convention

- `feat|fix|chore|docs|refactor: <summary>`
- **Commit frequently and automatically.** Each logical change gets its own commit — don't batch unrelated work. Never ask whether to commit; just do it once the change passes build+tests.

## Workflow Gates

- Any self-rate dimension ≤ 2 blocks the next epic. Fix it first.
- Any sanity-check FAIL blocks the next batch. Fix it first.
- Test baseline (known pre-existing failures) lives in `agent-docs/findings/test-baseline.md`. Only *new* failures count as regressions.

## Version Pinning

When something reaches a demo-worthy working state, pin the commit: `git branch pin/<short-description> <commit>`.

## State Contract

`GameState` is the sole writer of session-shaped data. Anything else reads `Session` or subscribes to `session:*` events on `GameEventBus`. See `agent-docs/findings/state-contract.md` — keep that file in sync whenever the contract changes.

## Code Move Exception

A story that is a pure code move with no behavior change does not need new tests — just keep the existing suite green. Call this out in the story's NOTES.

## Reminder

No wild edits. Route every change through `/patch` or `/epic-start`.
