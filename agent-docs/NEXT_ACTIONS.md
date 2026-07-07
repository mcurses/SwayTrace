# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 58_playtest-readiness — 2026-07-07

## Agent-executable follow-ups

None — E58 ships complete (3/3 stories, all ACs checked, zero new bugs). All flows tested via probes; ready for playtest.

## User setup & deployment (critical path)

- [ ] **Create Discord application.** (5 min, REQUIRED for production playtest) Navigate to https://discord.com/developers/applications → New Application → name (e.g., "SwayTrace Playtest") → OAuth2 section → copy Client ID and reset Client Secret. Add redirect URL: `https://cars.puhoy.net/auth/discord/callback`. Export to environment:
  ```bash
  export DISCORD_CLIENT_ID=<id>
  export DISCORD_CLIENT_SECRET=<secret>
  export SWAYTRACE_AUTH_SECRET=<random 32+ chars>
  export ADMIN_DISCORD_IDS=<your-discord-user-id>
  ```
  Then: `npm run deploy`. (Full instructions in agent-docs/DEPLOY.md § "Discord app setup".)
- [ ] **Verify server health.** After deploy, hit `/healthz` and confirm `{ ok: true, bootAtMs, uptimeSec, wsConnections, … }`. If `bootAtMs` is stale (earlier than expected), a zombie server is squatting the port — check `lsof -ti :3000` and kill the old process.

## Playtest launch

- [ ] **PLAYTEST READY — the batch E52–E58 is complete. Deploy (npm run deploy after setting Discord env vars per agent-docs/DEPLOY.md), then paste agent-docs/playtest-post.md into your forum. Pinned at branch pin/playtest-v1.**

## User gameplay verification (not agent-executable)

- [ ] **Run through the playtest golden path yourself (10 min).** Open cars.puhoy.net, drive instantly. Esc → Play → Host (confirm default room name, settings panel responsive, Start button works). Esc → Tracks → Load a custom track. Esc → Garage (see your name, car options, sign-in prompt if logged out). Esc → Editor button (desktop only). Mobile: hamburger ≡ button opens full menu (same tabs, no separate drawer). Probes 34/35/36/37/38/39 all ran green; if you hit a flow-blocking issue, capture it (screenshot/video) and file as P0XX.
- [ ] **Server operations sanity check.** Stop the server (`pm2 stop swaytrace`), verify backups exist in `~/swaytrace-backups/`, untar the latest into `~/.swaytrace` (after clearing it), restart the server, confirm rooms/sessions/tracks restored. Cron the backup script: `0 4 * * *  /home/max/code/swaytrace/scripts/deploy/backup.sh >> ~/swaytrace-backup.log 2>&1`. Check logs: `pm2 logs swaytrace` shows no crash/error spam.

## Playtest feedback collection

- [ ] **Gather playtest feedback on the 8-question checklist** (listed in playtest-post.md — copy-pasted into forum). Triage responses:
  - **Did it "just work"?** If not, capture the stuck step → file as P0XX (critical UX break).
  - **Hosting + invite smooth?** If fiddly, note the friction → E59+ UX polish.
  - **Race feel (countdown/lag/results)?** If jumpy, capture latency/desync → P0XX or E59 race-feel.
  - **Cars too different?** Tuning feedback → E60+ gameplay balance.
  - **Editor usable?** Authoring workflow → E59+ editor feedback.
  - **Crash/freeze/desync?** Capture reproduction steps → P0XX.
  - **Mobile playable?** Touch feel → E59+ mobile polish or P0XX if broken.
  - **One thing you'd change first?** Top UX pain → prioritize for E59+.

## Carry forward prior gameplay items

- [ ] **E57 UI review.** (Deferred to user discretion per E57 notes; visual probes captured in agent-docs/visual-probes/ui-consolidation/ if you want to see the intended layouts.)
- [ ] **E51 blob shadows.** Load a track with mountains at different heights. In daylight, confirm a taller mountain casts a visible shadow ONTO a shorter mountain/prop. Toggle off with `window.__SWAYTRACE_BLOB_SHADOWS__ = false` in DevTools to compare (A/B verify the darkening).
- [ ] **E50.3 ramp car shadow.** Drive tall/steep ramps; confirm the shadow stays attached to the car (no "snap to upper layer" detach).
- [ ] **E50 car contact shadow.** Daylight: car has a visible attached shadow on flat / ramp / bridge pointing away from the sun.
- [ ] **E49 unified-shadow-mask.** Prop on a bridge: under-bridge band has no lighter "negative shadow" cut.
- [ ] **E48 / E47 ramp behaviour, E46 occlusion, E45 model placement** — carried forward.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate).** iPhone + `?debug=1`, `dumpCanvasMemory()`, compare glMs (WebGL composite) vs 2D composite on actual hardware. Deferred pending real device access.
- [ ] **E43 iPhone canvas-memory check.** Same device, check peak canvas memory vs autofig8 baseline (−75% target per E43 notes).
