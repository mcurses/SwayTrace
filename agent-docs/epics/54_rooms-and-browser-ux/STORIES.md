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
- [ ] Room record gains `settings`: `name` (≤ 32 chars, sanitized), `isPublic` (exists),
  `raceDurationMs` (60 s–10 min, default 3 min), `carPolicy` (`any` | `fixed:<carType>`,
  default `any`), `maxPlayers` (2–16, default 8). Server validates every field; invalid PATCH
  → 400 with a reason string the UI can surface.
- [ ] Only the host can PATCH settings (session-id check, same rule as setTrack); changes
  broadcast over the E52.3 push channel; joiners see the change ≤ 1 s.
- [ ] `maxPlayers` enforced on join (room-full error surfaced inline in SessionPanel, form
  stays open — the P115 lesson).
- [ ] Unit tests for validation + authorization; probe 19 extended for settings PATCH.

### S54.2 — Rooms persist across server restart

**ACs:**
- [ ] Rooms (+ settings, host sessionId, current track) persist to sqlite via a store layer
  compatible with `sessionStore.ts` patterns; on boot the server restores non-expired rooms.
- [ ] Empty rooms expire: TTL (e.g. 30 min with zero members) pruned on a sweep; members
  re-attach on reconnect (E52.2 grace window) so a restart mid-race degrades to "everyone
  reconnects into the room, race aborted to lobby" — not "room gone".
- [ ] Restart drill in the probe: restart the throwaway server process; both clients reconnect;
  room + settings intact.
- [ ] Unit tests for the persistence round-trip and TTL sweep.

### S54.3 — Server browser + join-by-link

**ACs:**
- [ ] Browse tab rows show: room name, players/max, current track name, race status ("lobby" /
  "racing — 1:42 left" via race machine phase), and a Join button; sorted by player count desc;
  auto-refresh ≤ 5 s while the tab is open (push or cheap poll).
- [ ] `?room=<id>` on page load: after the instant-drive spawn, auto-join that room (fetch
  missing track like a normal join); bad/full/gone room → inline error toast, free drive
  untouched. "Copy invite link" button in the room view for the host and members.
- [ ] Room name shown in the top-left session badge instead of the raw id.
- [ ] Probe: join-by-link asserted (second client lands in the room via URL only).

### S54.4 — Host-leave handling: migration

**ACs:**
- [ ] When the host's grace window lapses (E52.2) or they explicitly leave: host migrates to
  the longest-present remaining member (deterministic rule, server-side); room continues; a
  toast announces the new host; if empty → TTL path.
- [ ] Mid-race host loss: race continues (machine is server-side, doesn't need the host);
  new host gets the start-race affordance next lobby.
- [ ] The old poll-based "revert everyone to temp session on host-left" behavior is removed.
- [ ] Unit tests for the migration rule; probe drill: kill host client, joiner becomes host
  and can start a race.
