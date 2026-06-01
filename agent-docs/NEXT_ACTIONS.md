# Next Actions

Overwritten by `/self-rate` at the end of each epic. Read by `/epic-start` Step 1.
Only contains the latest action items — not a history file.

**Source epic:** E31: multiplayer-sessions — 2026-06-01

## Prerequisites (from E31 audit)

- [ ] User gameplay verification (two-browser room test): open two browser tabs, load the same track in both. One tab clicks "Host a room" → creates a room. Second tab clicks "Browse public" → sees the room in the list, clicks it to join. Both tabs show the non-temp session label. Drive cars in both tabs; confirm you see each other. First tab clicks "Change track" in TrackManagerOverlay (while hosting). Second tab's track changes after ~5s (RoomController poll). First tab clicks "Leave room". Second tab automatically reverts to "Session: temp" after ~5s. Probe validates code; user eyes validate UX feel.
- [ ] Monitor room cleanup on disconnect: If you host a room and close the browser tab without clicking "Leave," the room persists on the server until the session expires (no timeout in E31). Future patch could add a "rooms with no active host connection" cleanup (check session heartbeat, prune stale rooms after 30s inactivity). Out of scope for E31 but good to document.
- [ ] Test room name edge cases: very long names (60 char limit), Unicode names, special chars (rooms table stores as string, should handle fine, but UX might break). Manual test: try to host a room named "🎉 Very long name here is longer than 60 characters should be capped" and confirm the name is truncated or rejected gracefully.

## Backlog (candidate epics for E32+)

- [ ] **Room profanity filter + moderation** — POST /rooms name validation (server-side profanity list). SessionPanel shows [BLOCKED] if rejected. Minor UX + reliability polish.
- [ ] **Room notifications via WebSocket** — replaces RoomController's 5s polling with event-driven updates (host broadcasts track change via WS, non-hosts receive immediately instead of ~5s latency). Perf optimization for large player counts (currently 15 polls/5s in a 16-person room).
- [ ] **Cross-room leaderboard aggregation** — extend GET /leaderboard to support aggregate="all" query param, returns top laps across all rooms. Feature expansion, useful for competitive play.
- [ ] **Room ownership + delete-mine UI** — add trash-icon button next to hosted room in Browse panel + in SessionPanel label when hosting. Calls DELETE /rooms/:id (host-only). Small follow-up to E31.
- [ ] **Room invite links** — generate short share URLs (e.g., `?room=abc123`) instead of requiring "Browse" tab discovery. Improves private-room UX (unlisted rooms later). Medium scope.
- [ ] **Perf gate: dashboard / metrics** — monitor WebSocket message throughput, CPU usage during multiplayer, frame rate under 16-player load. Add live-debug panel for network stats. Supports scaling verification.
- [ ] **Editor: track auto-save** — every 30s, POST /tracks (update) instead of requiring manual Publish. Out of scope for track-sharing v1 (tracks immutable), but natural follow-up.

---

## QA Checklist

- [ ] Verify no new typecheck errors: `npm run typecheck` (currently clean)
- [ ] Verify no new test regressions: `npm test` (currently 293/296 green, 3 pre-existing in Score.test.ts)
- [ ] Run probe 19 locally: `node scripts/probes/19-rooms.mjs` (expect exit 0, 4/4 assertions green)
- [x] Run probes 17 + 18 — superseded by `src/server/__tests__/api.test.ts` (jest+supertest, 14/14 green); old probes deleted in P097
- [ ] Manual smoke: two-browser E31 room flow (as above)
- [ ] Manual smoke: two-browser E30 track publish + browse flow (as above)

---

## Notes

**Build status:** ✅ webpack clean, 35.6 MiB bundle
**Typecheck status:** ✅ zero new errors, TypeScript strict enforced
**Test status:** ✅ 293/296 green (baseline: 3 pre-existing Score.test.ts failures)
**Self-rating:** 5.0/5.0 (both E30 and E31)
**Gate status:** CLEAR — all dimensions ≥ 3, proceed to next epic

**E31 highlights:**
- Real multiplayer rooms with host/join/browse (6/6 stories complete)
- Temp sessions truly private via server-side roomId broadcast filter
- RoomController polls for track changes (non-host clients auto-follow)
- SessionPanel UI shows current room label + host/leave actions

**E30 highlights:**
- One-click track publish with share URL (5/5 stories complete)
- Browse-server tab lists public shared tracks by author
- P090 validation surfaced to user (clear error messages)

**Date of audit:** 2026-06-01
**Auditor:** fresh-minded code review (zero prior context)
