# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 65 more-sign-in-providers — 2026-11-17

- [ ] Owner decides how to remove `.discord-app` from local history (`c9bc818`, `a2b12ea`) before anything is pushed, or rotates the Discord secret. Done = `git log --all -- .discord-app` shows nothing, or the secret was rotated and the owner said so. (Waits for the owner.)
- [ ] Replace `req: any` (server.ts `resolveAccount`) and the `any` in `FetchLike` (src/server/authService.ts) with small types. Done = no `any` added by E65 in non-test code, typecheck clean, suite green.
- [ ] Before committing, check `git status` and stage by name; keep credential-file patterns in `.gitignore` before such a file is created. Done = no credential file shows up in the next epic's commits.
- [ ] Record the owner's real-iPhone numbers in `agent-docs/findings/` using the E62.9 procedure when the run is done (owner's step); until then keep E62 marked "device numbers pending" in PROGRESS.md. (Waits for the owner's run; not something to do in code.)
