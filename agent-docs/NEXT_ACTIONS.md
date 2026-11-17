# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 64 visual-consistency — 2026-11-17

- [x] Add a typed `fakeKeyEvent` helper for the keyboard tests (keyboardCards.test.tsx, cardActivation tests) and drop the five `as unknown as React.KeyboardEvent` casts. Done = no such cast in those tests, typecheck clean, suite green.
- [x] Keep commit subjects at or under 100 characters. Done = every subject in the next epic's `git log --oneline` is 100 characters or fewer.
- [x] Refresh the "Overall" counts in `agent-docs/findings/test-baseline.md` as part of the epic's final story, not afterwards. Done = numbers match a fresh `npm test` at epic close.
- [ ] Record the owner's real-iPhone numbers in `agent-docs/findings/` using the E62.9 procedure when the run is done (owner's step); until then keep E62 marked "device numbers pending" in PROGRESS.md. (Waits for the owner's run; not something to do in code.)
