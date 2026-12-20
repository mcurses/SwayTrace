# SwayTrace — deployment & ops

> **Changed 2026-12-20: the server no longer runs under pm2.** It runs as the
> restricted user `swaytrace` under systemd (`swaytrace.service`): code in
> `/opt/swaytrace`, data in `/var/lib/swaytrace`, secrets in
> `/etc/swaytrace/swaytrace.env` (root only; `sudo systemctl restart swaytrace`
> after an edit), logs with `sudo journalctl -u swaytrace`. `npm run deploy`
> already targets this layout. A nightly job on quilton installs non-breaking
> security fixes into the server's dependencies. The pm2 commands, the
> `~/code/swaytrace` and `~/.swaytrace` paths and `ecosystem.config.js` below
> describe the setup before that date; the unit file and the updater are kept
> in the home repo under `quilton/app-updater/`.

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

Put these in the host-only settings file `~/.config/swaytrace/swaytrace.env`
(`KEY=VALUE` per line, chmod 600; another path via `SWAYTRACE_ENV_FILE`).
`scripts/deploy/ecosystem.config.js` reads it on every pm2 load, and the
deploy never overwrites it (E65.8); do not edit secrets into
`ecosystem.config.js`, the deploy copies that file over the host's copy.
After an edit: `cd ~/code/swaytrace && pm2 startOrReload ecosystem.config.js --update-env`.
**Never commit real secrets.**

**Switching on sign-in** (Discord, GitHub, Google, Apple), the moderator
list and rotating the Apple key: step by step in
[`docs/sign-in-setup.md`](../docs/sign-in-setup.md).

| Var | Needed for | Notes |
|-----|-----------|-------|
| `PORT` | always | 3001 on the live box (nginx upstream) |
| `NODE_ENV=production` | always | hard-disables `DEV_FAKE_AUTH`, serves `dist/` |
| `SWAYTRACE_AUTH_SECRET` | **always in production** | 64 random hex (`openssl rand -hex 32`). With `NODE_ENV=production` the server **refuses to start** when it is missing or shorter than 32 characters (E60.6). Outside production it warns and uses a per-boot secret |
| `SWAYTRACE_PRESENCE_GRACE_MS` / `SWAYTRACE_PRESENCE_SWEEP_MS` | room presence (E60.4) | default 45000 / 5000: a room member without a live connection for the grace period leaves the room |
| `SWAYTRACE_ALLOWED_RETURN_ORIGINS` | login from another origin (E60.1) | comma-separated origins the login may return to besides the server's own |
| `SWAYTRACE_DEBUG_LOG` | diagnostics (E60.1) | `1` turns the debug-log endpoint on in production; off by default |
| `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET` | Discord login | from the Discord developer portal (see below) |
| `SWAYTRACE_ADMINS` | moderation (E65.5) | comma-separated `provider:id` entries (`discord:`, `github:`, `google:`, `apple:`) that get `/admin`; a bare id means a Discord id |
| `ADMIN_DISCORD_IDS` | moderation (older) | still read alongside `SWAYTRACE_ADMINS`; bare ids are Discord ids |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | GitHub login (optional) | |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google login (optional, E65.3) | scope `openid profile` only |
| `APPLE_TEAM_ID` / `APPLE_SERVICES_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY_PATH` (or `APPLE_PRIVATE_KEY`) | Apple login (optional, E65.4) | all four needed; the `.p8` lives outside the app dir, chmod 600 |
| `SWAYTRACE_PUBLIC_URL` | OAuth callbacks behind a proxy | e.g. `https://cars.puhoy.net` |
| `SWAYTRACE_DATA_DIR` | override state dir | default `~/.swaytrace` |
| `SWAYTRACE_WS_PER_IP` | NAT-heavy venues / load tests | default 8 |

### Sign-in app setup (USER task)

See [`docs/sign-in-setup.md`](../docs/sign-in-setup.md): console steps per
provider, return addresses, settings, restart, the check with
`/auth/providers`, finding your own id for `SWAYTRACE_ADMINS`.

Until a provider is set up the game runs fully: uploads just require
sign-in, and with no provider the game says sharing is not available on
this server, so the community browser stays read-only.

## State & backups

All server state is under `SWAYTRACE_DATA_DIR` (`~/.swaytrace`):
`sessions.db` (sessions + best laps), `rooms.db` (E54), `accounts.db`
(E56), and `tracks/` (shared track json).

`scripts/deploy/backup.sh` packs all of it into a timestamped tarball
(keeps 14). The databases are live WAL databases, so each one is copied
with sqlite's online backup (`scripts/deploy/backup-db.js`, the same
mechanism as the sqlite3 shell's `.backup`) and checked before it goes
into the tarball: one complete file per database, no `-wal`/`-shm`
files (E60.6). It needs `node` and the app's `node_modules`, so run it
from the deployed checkout. The backups stay on the same machine; copying
them elsewhere is not set up.
Cron it:

```cron
0 4 * * *  /home/max/code/swaytrace/scripts/deploy/backup.sh >> ~/swaytrace-backup.log 2>&1
```

Restore: `pm2 stop swaytrace` → remove any `*.db-wal` / `*.db-shm`
left in `~/.swaytrace` (they belong to the old databases) →
`tar -xzf <backup> -C ~/.swaytrace` → `pm2 start swaytrace`. A jest
drill (`opsBasics.test.ts`) backs up a database that is open and
mid-write and reads every row back from the tarball.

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

**Rotation (E60.6).** pm2 does not rotate on its own; without this the
two log files grow until the disk is full. One-time setup on the host:

```bash
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M     # rotate a file at 10 MB
pm2 set pm2-logrotate:retain 14        # keep 14 rotated files per log
pm2 set pm2-logrotate:compress true
pm2 set pm2-logrotate:rotateInterval '0 0 * * *'   # and once a day
pm2 save
```

Check with `pm2 conf pm2-logrotate`. It covers `logs/swaytrace.*.log`
and `~/.pm2/logs`.

**Session keys in access logs.** The game socket carries the session
key in its URL (`/ws?session=…&key=…`), so the proxy's access log
records it. On the nginx side either leave the query string out of the
log format for `/ws` or turn `access_log off` for that location; treat
existing access logs as sensitive.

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
