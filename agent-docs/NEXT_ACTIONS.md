# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** 56_accounts-and-upload-moderation — 2026-07-07

## Agent-executable follow-ups

None — E56 ships complete (4/4 stories, all ACs checked, no known bugs). Awaits user operational setup (Discord app registration).

## User setup (required before deploy)

- [ ] **Create Discord application (~5 min).** Navigate to https://discord.com/developers/applications, click "New Application", name it (e.g., "SwayTrace Playtest"), accept ToS. In OAuth2 section: (1) Copy Client ID. (2) Click "Client Secret" → "Reset" → copy secret. (3) Add redirect URL: `https://cars.puhoy.net/auth/discord/callback`. Set server environment: `DISCORD_CLIENT_ID=<id>`, `DISCORD_CLIENT_SECRET=<secret>`, `SWAYTRACE_AUTH_SECRET=<random 32+ chars>`, `ADMIN_DISCORD_IDS=<your user id>`. Restart server. Buttons appear in AccountSection popover.

## User gameplay verification (not agent-executable)

- [ ] **E56 accounts & upload moderation (NEW).** Sign in with Discord. Upload a track; confirm it's pending in ?mine=1 and invisible in Browse-server community list. Use /admin page to approve it; track should move to community browser. Upload another, reject with reason at /admin; confirm it disappears from community and reason shows in ?mine. Report the approved track 3 times (from different accounts or same?); confirm it quarantines (approved → pending, sorted top). Ban an author from /admin; confirm future login fails.
- [ ] **E55 car policy.** In a fixed-car room, confirm everyone's car switches when you join (car select locks with tooltip). Leave the room and rejoin a 'any' car room — your previously selected car restores. Check the leaderboard filter dropdown shows only cars that have laps, and filtering by car narrows the rows. Test with a second player in a host-locked room: their car switches on join, yours does too, both locked, select disabled; host relaxes policy to 'any', both cars unlock and restore to each player's choice.
- [ ] **E54 rooms UX.** Host a room, open settings (duration/players/car policy/visibility), share an invite link (`?room=`), have the host leave and confirm the promoted host can start races. Verify room persists across a server restart (kill + respawn game server while connected), and the rejoining player lands back in the same room.
- [ ] **E53 race loop feel.** Host a room, start a 3-min race with a friend or second device: countdown feel, GO timing, live standings, results ranking. Confirm card positions stable, "left" status shows cleanly, results appear on time.
- [ ] **E51 mountains/props receive shadows.** Load a track with mountains at different heights (or props/models). In daylight, confirm a taller mountain/bridge casts a visible shadow ONTO a shorter mountain/prop, and a mountain self-shadows up its slope. The A/B probe proves the pixels darken (81-151 lum); your eyes confirm it looks right and the day-cycle motion feels good. Toggle off with `window.__SWAYTRACE_BLOB_SHADOWS__ = false` in DevTools if you want to compare.
- [ ] **E50.3 ramp car shadow.** Drive ramps (esp. tall/steep ones) — confirm the shadow stays attached to the car, no "snap to upper layer". (User already said "good enough"; re-confirm if you hit a track where it detaches and capture which ramp.)
- [ ] **E50 car contact shadow.** Daylight: the car has a visible attached shadow on flat / ramp / bridge that points away from the sun and lengthens toward dusk.
- [ ] **E49 unified-shadow-mask.** Prop on a bridge: under-bridge band has no lighter "negative shadow" cut.
- [ ] **E48 / E47 ramp behaviour, E46 occlusion, E45 model placement** — carried forward.
- [ ] **E44.5 Safari real-device run (CRITICAL for v2 gate)** + **E43 iPhone canvas-memory check** — carried forward; iPhone + `?debug=1`, `dumpCanvasMemory()`, compare glMs vs composite.
