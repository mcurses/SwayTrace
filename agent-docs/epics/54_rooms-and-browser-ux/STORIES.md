# E54 — Rooms & server-browser UX

**Goal:** hosting and finding a game feels polished: rooms have real settings (name,
public/private, race duration, car policy, max players), the browser shows what you'd want to
know before joining (players, track, race status), rooms are joinable by link and survive a
server restart, and a host leaving is handled gracefully.

## Current state

- `src/server/roomStore.ts` — in-memory CRUD, 50-room cap, 16 per room, destroyed on restart.
- `src/ui/components/SessionPanel.tsx` — host / browse public rooms / join by ID / leave;
  compact top-left badge.
- Host authority for track selection exists (P094 fix); host-left detection via the 5 s poll
  reverts joiners to temp session (E52.3 replaces the transport).
- `?track=<id>` URL param exists for shared tracks — precedent for `?room=<id>`.
- Sessions + best laps already persist in sqlite (`src/server/sessionStore.ts`, E28).

## Findings Reference

- `src/server/roomStore.ts`, `src/server/sessionStore.ts`, `server.ts` room REST endpoints.
- `src/ui/components/SessionPanel.tsx`, `src/net/RoomController.ts`.
- `scripts/probes/19-rooms.mjs`, probe-34 harness.

## Non-Goals

- Matchmaking. Voice/chat. Cross-room spectating.
- Account-gated hosting (rooms stay anonymous; accounts arrive in E56 for uploads).

## Stories

### S54.1 — Room settings model + host-only PATCH

**ACs:**
- [x] `settings`: `raceDurationMs` (10 s–10 min — floor matches the E53 machine clamp, not the
  scaffolded 60 s; default 3 min), `carPolicy` (`any` | `fixed:<carType>`, default `any`),
  `maxPlayers` (2–16, default 8); plus `name` (≤ 60 to match create(), not the scaffolded 32)
  and `isPublic` editable through the same patch. Per-field validation, first violation →
  400 + reason. Race start uses the room's duration.
- [x] Host-only (403 otherwise); changes push 'settings-changed' over the E52.3 channel —
  probe 36 U1 measures 5–7 ms to the joiner.
- [x] `maxPlayers` enforced on join (503 room-full; SessionPanel join-error stays inline with
  the form open — the P115 pattern, unchanged); lowering below the current count kicks
  nobody, blocks new joins.
- [x] 7 store tests + E54.1 api.test block; settings coverage moved to the NEW probe 36
  instead of extending 19 (19 keeps its original lifecycle scope).

### S54.2 — Rooms persist across server restart

**ACs:**
- [x] `RoomPersistence` (better-sqlite3, rooms.db beside sessions.db): JSON blob per room
  incl. settings/host/track/participants; RoomStore takes an optional adapter, restores on
  boot with defensive defaults, persists every mutation; in-memory fallback for tests.
- [x] Members re-attach via E52.2 reconnect (membership is REST-keyed and now persisted); a
  mid-race restart degrades to "everyone reconnects into the room" (race state itself is
  in-memory → aborts to lobby, acceptable). Empty-room TTL — DEVIATION: dropped entirely;
  S54.4's last-leaver-deletes rule means an empty room cannot exist, so there is nothing to
  sweep.
- [x] Restart drill — DEVIATION from scaffold: lives in `api.restart.test.ts` (spawn server →
  create/join/configure → SIGTERM → respawn same data dir → room restored) because the
  probe harness deliberately reuses the shared game server (E52.1 note) and must not kill it.
- [x] 3 persistence round-trip tests + the real-process drill.

### S54.3 — Server browser + join-by-link

**ACs:**
- [x] Browse rows: name · host · players/max · track display name (server resolves
  shared_<id> → bundle.name, cached; local-only ids fall back to the raw id) · race status
  ("lobby" / "racing — 1:42 left" from the room's machine) · join affordance; fullest rooms
  first; 5 s auto-refresh while the list is visible.
- [x] `?room=<id>` auto-join after the instant-drive spawn (mirrors ?track=; missing tracks
  fetched by the normal join path); failure → toast, free drive untouched; "Copy invite
  link" for any member.
- [x] Session badge already showed the room NAME (E31) — verified, no change needed.
- [x] Probe 36 U2 (third context lands in the room via URL only) + U3 (row detail asserted).

### S54.4 — Host-leave handling: migration

**ACs:**
- [x] Explicit host leave → longest-present member promoted (Set insertion order = earliest
  joiner; deterministic; order survives persistence); 'host-changed' push announces it (toast
  via the E52.3 member-notice path); last member leaving deletes the room (replaces the TTL
  idea — see S54.2). NOTE: ws-drop does NOT trigger migration by design — membership is
  REST-keyed, so a host on flaky Wi-Fi keeps the room and resumes (E52.2).
- [x] Mid-race host loss: machine is server-side and room-scoped — race unaffected;
  RoomController re-derives isHost from EVERY pushed summary, so the promoted member gets
  the start affordance live (probe 36 U4: promoted member starts a race others see).
- [x] Old revert-to-temp-on-host-left removed (probe 19 T4 + api lifecycle test updated to
  assert migration). BONUS fix: RoomController.join leaves the previous room first — zombie
  memberships could otherwise be promoted to host.
- [x] 4 new store tests + RoomController promotion/demotion test + probe 36 U4 drill;
  probes 19/34/35/36 green, jest 633 pass.
