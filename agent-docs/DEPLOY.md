# SwayTrace — deployment & ops

Live host: **cars.puhoy.net** (box `quilton`, server on :3001 behind
nginx, pm2-supervised). This doc is the fresh-box bring-up + the ops
runbook. Deploy assets live in `scripts/deploy/`.

## One command (after bootstrap)

```bash
npm run deploy   # build locally → rsync → npm install remote → pm2 reload
```

`scripts/deploy/deploy.sh` is idempotent; the header comments have the
full one-time bootstrap (pm2 install, app dir, pm2 startup, nginx, TLS).

## Environment variables (set on the host)

Edit these into `scripts/deploy/ecosystem.config.js`'s `env` block (or
export them in the pm2 environment). **Never commit real secrets.**

| Var | Needed for | Notes |
|-----|-----------|-------|
| `PORT` | always | 3001 on the live box (nginx upstream) |
| `NODE_ENV=production` | always | hard-disables `DEV_FAKE_AUTH`, serves `dist/` |
| `SWAYTRACE_AUTH_SECRET` | accounts (E56) | 64+ random hex. If unset the server warns and uses a per-boot secret — logins reset on every restart |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Discord login | from the Discord developer portal (see below) |
| `ADMIN_DISCORD_IDS` | moderation | comma-separated Discord user ids that get `/admin` |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub login (optional) | second provider |
| `SWAYTRACE_PUBLIC_URL` | OAuth callbacks behind a proxy | e.g. `https://cars.puhoy.net` |
| `SWAYTRACE_DATA_DIR` | override state dir | default `~/.swaytrace` |
| `SWAYTRACE_WS_PER_IP` | NAT-heavy venues / load tests | default 8 |

### Discord app setup (~5 min, USER task)

1. https://discord.com/developers/applications → **New Application**.
2. **OAuth2** → copy the **Client ID** + **Client Secret**.
3. OAuth2 → **Redirects** → add `https://cars.puhoy.net/auth/discord/callback`.
4. Put the id/secret + your own Discord user id (as `ADMIN_DISCORD_IDS`)
   + a fresh `SWAYTRACE_AUTH_SECRET` into the pm2 env; `npm run deploy`.
5. Verify: sign in on the site, upload a track (it's `pending`), approve
   it at `https://cars.puhoy.net/admin`.

Until this is done the game runs fully — uploads just require sign-in,
and no provider is offered, so the community browser stays read-only.

## State & backups

All server state is under `SWAYTRACE_DATA_DIR` (`~/.swaytrace`):
`sessions.db` (sessions + best laps), `rooms.db` (E54), `accounts.db`
(E56), and `tracks/` (shared track json).

`scripts/deploy/backup.sh` tarballs all of it (timestamped, keeps 14).
Cron it:

```cron
0 4 * * *  /home/max/code/swaytrace/scripts/deploy/backup.sh >> ~/swaytrace-backup.log 2>&1
```

Restore: `pm2 stop swaytrace` → `tar -xzf <backup> -C ~/.swaytrace` →
`pm2 start swaytrace`. (Drill run 2026-07-07 against a scratch dir: all
four artifacts round-trip.)

## Health & liveness

`GET /healthz` → JSON: `{ ok, bootAtMs, uptimeSec, wsConnections,
publicRooms, playersInRooms, hardening: {...} }`.

`bootAtMs` is the **stale-process detector** — if a probe or a human
sees an old boot time, a zombie server from a previous session is
squatting the port (this bit us repeatedly during E52/E58; check
`lsof -ti :3000` and the process age).

## Logs

pm2 writes `logs/swaytrace.out.log` + `logs/swaytrace.err.log` (also
`~/.pm2/logs`). `pm2 logs swaytrace` to tail. Malformed frames /
rate-limit drops are counted in `/healthz.hardening`, not logged per
event (E58.2), so a flood doesn't fill the disk.

## Abuse hardening (E58.2) — live defaults

- ws: 32 KB frame cap, 90 msg/s per connection (2 s burst), 8
  connections per IP (1013 on excess).
- REST: ~5 req/s per IP on the unauthenticated surface (rooms /
  leaderboard / session / tracks / auth), 10 rooms/min creation.
- Uploads: account-gated, 2 new tracks/day/account, 1.5 MB body cap
  (the P090 global json limit), server-side bundle validation.

All budgets sit far above real gameplay; a normal player never hits
them. Load test: `node scripts/loadtest/bots.mjs --bots=20 --seconds=10`
(start the server with `SWAYTRACE_WS_PER_IP=64` — the bots share one IP).
