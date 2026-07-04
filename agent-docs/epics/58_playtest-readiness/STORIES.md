# E58 — Playtest readiness

**Goal:** the final pass before posting in forums: walk the entire new-player journey
end-to-end as an agent and fix the friction, harden the server against casual abuse, and ship
the ops basics (backups, logging) plus a paste-ready "how to play" blurb.

## Current state

Set by E52–E57 outcomes; this epic is deliberately written as a checklist-pass, refined at
epic-start against what actually landed.

## Findings Reference

- P093 deployment notes (cars.puhoy.net, pm2, `~/.swaytrace/`).
- probe-34/35 harness; `agent-docs/findings/test-baseline.md`.

## Non-Goals

- New features. Marketing site. Analytics/telemetry beyond error logging.

## Stories

### S58.1 — End-to-end journey walkthrough + friction log

**ACs:**
- [ ] Agent-driven full journey in a real browser, fresh profile, desktop AND mobile viewport:
  land → drive → open menu → pick car → find room via browser → join → race a full loop →
  results → sign in (fake auth) → upload a track → see pending → (admin) approve → find it in
  community browse → load it. Every stumble recorded in
  `agent-docs/findings/playtest-friction-2026-07.md` with severity.
- [ ] All CRITICAL/HIGH friction items fixed within this story (or filed as explicit stories
  if structural, with the epic reported as incomplete accordingly — no silent deferrals).
- [ ] The journey is captured as probe 36 (subset assertable headlessly) so the golden path
  stays locked.

### S58.2 — Server abuse hardening

**ACs:**
- [ ] Per-connection ws message rate cap (tuned above real gameplay cadence, e.g. 90 msg/s
  sustained) → excess dropped + counter; oversized ws frames (> 32 KB) rejected; per-IP
  connection cap (e.g. 8) with clear close code.
- [ ] REST rate limits on the unauthenticated endpoints (rooms CRUD, leaderboard) — modest
  per-IP budgets; body-size limits on every JSON endpoint (tracks already capped in E56.2).
- [ ] Malformed protobuf/JSON never crashes the server: decode failures logged + connection
  survives (fuzz-tested in jest with garbage frames).
- [ ] Load sanity: scripted 20-simulated-client run (protobuf bots, no browsers) stays
  responsive (p95 echo < 100 ms locally) — script committed under `scripts/loadtest/`.

### S58.3 — Ops + forum-post kit

**ACs:**
- [ ] Backup script (sqlite + tracks dir → timestamped tarball, retention 14) + cron/pm2 note;
  server error logging to file with rotation; `/healthz` endpoint (uptime, room count, member
  count) for a quick liveness check.
- [ ] `agent-docs/DEPLOY.md` updated: fresh-box bring-up, env vars (OAuth creds, admin ids,
  data dir), backup/restore drill actually executed once against a scratch dir.
- [ ] `agent-docs/playtest-post.md`: short "what is this / how to play / how to host a room /
  how to share a track / known limitations" blurb the user can paste into a forum post, plus a
  feedback-form question list.
- [ ] Full probe suite + jest green vs baseline; version pinned per the repo rule
  (`git branch pin/playtest-v1 <commit>`).
