# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 63 nicer-editor-and-track-manager — 2026-11-17

- [ ] Replace the nine `as any` / `(t: any)` in `src/server/__tests__/api.test.ts` (report and re-publish tests) with a typed response shape for the upload and admin-list replies. Done = no `any` added by E63 in that file, typecheck clean.
- [ ] Update the "Overall" counts in `agent-docs/findings/test-baseline.md` to 151 suites / 1157 tests. Done = numbers match a fresh `npm test`.
- [ ] Keep commit subjects under about 100 characters; put the detail in the body. Done = next epic's `git log --oneline` fits one screen line each.
- [ ] Record the owner's real-iPhone numbers in `agent-docs/findings/` using the E62.9 procedure when the run is done (owner's step); until then keep E62 marked "device numbers pending" in PROGRESS.md. (Waits for the owner's run; not something to do in code.)
