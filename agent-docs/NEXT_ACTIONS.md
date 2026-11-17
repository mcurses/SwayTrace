# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E60 server-safe-for-strangers — 2026-11-17

- [ ] Replace `req: any`/`res: any` in the E60 server.ts handlers (session claim, session read, debug-log, return origin) with express types, and remove the two `fetch as any`.
- [x] Probes 16 (host and join), 34 (two clients) and 39 (playtest journey) were run against the final E60 code on 2026-11-17 and pass (recorded in the epic's NOTES.md, "Final proof"); the auditor did not rerun them.
- [ ] Reconcile or close the unchecked ACs in epics 04, 06, 11, 26, 37 so the completion audit is signal rather than noise.
