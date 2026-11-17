# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 65 more-sign-in-providers — 2026-11-17

- [x] `.discord-app` removed from local history on 2026-11-17 on the owner's word: the epic's commits were rebuilt without the file (old ids `c9bc818`, `a2b12ea` are now `704531b`, `1041797`); `git log --all -- .discord-app` shows nothing. The secret was not rotated; it never left this Mac except to the host's settings file.
- [ ] Replace `req: any` (server.ts `resolveAccount`) and the `any` in `FetchLike` (src/server/authService.ts) with small types. Done = no `any` added by E65 in non-test code, typecheck clean, suite green.
- [ ] Before committing, check `git status` and stage by name; keep credential-file patterns in `.gitignore` before such a file is created. Done = no credential file shows up in the next epic's commits.
- [ ] Record the owner's real-iPhone numbers in `agent-docs/findings/` using the E62.9 procedure when the run is done (owner's step); until then keep E62 marked "device numbers pending" in PROGRESS.md. (Waits for the owner's run; not something to do in code.)
