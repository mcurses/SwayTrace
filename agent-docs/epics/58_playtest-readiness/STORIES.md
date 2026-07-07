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
- [x] Probe 39 drives the full golden path in a real browser, fresh profile: land+drive
  (<1 s) → Garage pick car → Tracks search+Load → Play one-click Host → race
  (Start→countdown→GO→lap→results) → invite via ?room= (second context sees the racer). 6/6
  twice. Account/upload/moderation journey is covered by probe 37 (E56), so 39 focuses on the
  race golden path (the two together = the full walkthrough). Mobile menu parity = probe 38 M6.
  Friction recorded in `findings/playtest-friction-2026-07.md` with severities.
- [x] Both HIGH items fixed in-story: one-click hosting (empty name → default), lap-at-phase-
  boundary no longer lost (tick-before-record). MED/LOW logged, none blocking.
- [x] Golden path locked as probe 39 (+ 37/38); real-UI JS-dispatch clicks documented (the
  menu re-renders on the 1 s room poll — a friction finding in itself).

### S58.2 — Server abuse hardening

**ACs:**
- [x] ws: 90 msg/s per connection (2 s burst) → dropped + counted; 32 KB frame cap; per-IP
  connection cap 8 → close 1013 (SWAYTRACE_WS_PER_IP override). RateLimiter token-bucket
  (5 unit tests).
- [x] REST per-IP budgets on the unauthenticated surface (5 req/s, 300 burst) + 10 rooms/min;
  JSON body caps = the P090 1 MB parser (documented).
- [x] Malformed frames never crash — try/caught + fuzz-proven (api.hardening.test.ts, 5 drills
  on a real process: garbage, oversize, flood, 9th-conn 1013, REST 429).
- [x] `scripts/loadtest/bots.mjs`: 20 protobuf bots @30 Hz, one room — 117k msgs, echo p50
  1 ms / p95 3 ms / max 5 ms, zero drops (PASS < 100 ms).

### S58.3 — Ops + forum-post kit

**ACs:**
- [x] `backup.sh` (sqlite dbs + tracks → timestamped tarball, retention 14; backup+restore
  drill run against a scratch dir — all four artifacts round-trip); pm2 already writes rotating
  out/err logs; `/healthz` returns uptime + ws/room/player counts + hardening counters +
  bootAtMs (stale-server detector).
- [x] `DEPLOY.md`: fresh-box bring-up, full env-var table, Discord app walkthrough, backup/
  restore runbook, hardening defaults.
- [x] `playtest-post.md`: short + long forum copy, how-to-play, honest known-limitations,
  8 feedback questions.
- [x] jest 670 pass + 3 baseline; lint 0 errors; pinned `pin/playtest-v1`. Full probe-suite
  gate run at epic close.
