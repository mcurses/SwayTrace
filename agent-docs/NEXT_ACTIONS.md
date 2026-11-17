# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 62 survives-on-a-phone — 2026-11-17

- [x] Clean `agent-docs/epics/62_survives-on-a-phone/STORIES.md`: delete the stray "### S62.2) a second recording is" fragment and the duplicate "## Stories" heading (lines 44-47), and note why there is no S62.8. Done = file has one Stories heading and reads in order.
- [x] Update the "Overall" counts in `agent-docs/findings/test-baseline.md` to 133 suites / 931 tests (3 Score tests stay `it.failing`). Done = numbers match a fresh `npm test`.
- [x] Replace the `as any` in the `ensureLocalPlayer` call of the new PlayerManager test (added in a4f966f) with a typed partial player-config stub. Done = no `as any` in that test, typecheck clean.
- [x] Move the repeated `globalThis as unknown as Record<string, unknown>` and fake-canvas casts in the E62 tests (installAgent.test.ts, TiledCanvas/GLCompositor tests) into one typed helper under `src/render/gl/testing/`. Done = tests call the helper, cast count in those files drops, suite still green.
- [ ] Record the owner's real-iPhone numbers in `agent-docs/findings/` using the E62.9 procedure when the run is done (owner's step); until then keep E62 marked "device numbers pending" in PROGRESS.md. (Waits for the owner's run; not something to do in code.)
