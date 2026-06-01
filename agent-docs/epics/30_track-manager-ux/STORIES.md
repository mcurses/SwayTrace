# Epic 30 — track-manager UX

**Goal.** Make the track-sharing flow obvious. Local creators get a
one-click "Publish" button; everyone gets a "Browse server" tab that
lists shared tracks and downloads on click. No CLI, no copy-paste of
URLs.

## Audit-driven scope

Current state:
- `POST /tracks` + `GET /tracks` + `GET /tracks/:id` exist (E05), hardened in P090.
- `TrackManagerOverlay.tsx` already has a "Save & Share" affordance via
  `publishSharedTrack` (`TrackSharingClient.ts`), and `listSharedTracks`
  exists too — but they're not surfaced as a discoverable Browse tab.
- No "author" attribution on shared tracks; no thumbnail badge for the
  source (built-in vs. local vs. server-downloaded).

## Out of scope

- Track ratings / star / play-count (later, if useful)
- Tags / search (the list is small; sort-by-recent is enough)
- Versioning / edit-in-place (a published track is immutable today; a
  new edit becomes a new id)
- Track ownership / delete-mine (E31 covers session identity; ownership
  on top can be a follow-up patch)

---

## S30.1 — `authorSessionId` on shared tracks

Server: `POST /tracks` body may include `authorSessionId` (string, ≤64,
matches `SESSION_ID_PATTERN`). When present, the stored bundle stamps
`authorSessionId` + `authorName` (joined from the sessions table on
read). When absent, the track is anonymous.

`GET /tracks` list returns each entry with `authorSessionId` and
`authorName` so the UI can show "by Alice" badges.

### Acceptance
- [x] Server validates + stores `authorSessionId` on `POST /tracks`.
- [x] `GET /tracks` list returns `{id, name, createdAt, authorSessionId, authorName}`.
- [x] `GET /tracks/:id` returns the stored bundle including `authorSessionId`.
- [x] Jest tests for the server-side validation in `src/server/__tests__/`.

---

## S30.2 — `TrackSharingClient` extensions

Client wrapper learns to send the current sessionId as `authorSessionId`
on publish. The list endpoint already returns the new fields; add the
shape to `SharedTrackListItem`.

### Acceptance
- [x] `publishSharedTrack` includes `authorSessionId` (read from `SessionId.ts`).
- [x] `SharedTrackListItem` exposes `authorName` and `authorSessionId`.
- [x] No regressions in existing TrackManagerOverlay flows.

---

## S30.3 — "Browse server" tab in TrackManagerOverlay

New tab next to "My tracks" that lists every shared track from the
server. Columns: name, by-author, when (relative time). Click row →
download into local storage + open / load (consistent with how the
overlay handles other tracks today).

Refresh on tab open + a "Refresh" button. Empty state: "No tracks
shared yet. Be the first."

### Acceptance
- [x] New tab visible in `TrackManagerOverlay`.
- [x] List renders the server's tracks; empty state when list is empty.
- [x] Click row downloads the bundle into localStorage and triggers
      `loadTrack(local_id)` exactly as the "My tracks" rows do.
- [x] "Refresh" button re-fetches without closing the overlay.

---

## S30.4 — One-click "Publish" + share URL toast

On any local track row, add a "Publish" button (icon + text). On click:
upload via `publishSharedTrack`. On success: toast with the share URL
(copy-to-clipboard). On error: toast with reason returned by P090
validation.

### Acceptance
- [x] "Publish" button visible on local tracks (not on built-ins; not
      on already-published-elsewhere tracks unless they're owned).
- [x] Success path shows a toast with the URL and copies it to the
      clipboard.
- [x] Failure path shows the server's `reason` string.

---

## S30.5 — Probe `18-track-manager.mjs`

End-to-end Playwright probe:
1. Author creates a tiny track and clicks Publish.
2. Browser 2 opens the overlay, switches to Browse-server tab.
3. Asserts the new track appears, downloads it.
4. Loads it, confirms `getCurrentTrackId` matches.

### Acceptance
- [x] `scripts/probes/18-track-manager.mjs` added.
- [x] 4/4 assertions pass against a real server.

---

## Done-when

All 5 stories' ACs checked. `/self-rate` ≥ 3 across every dimension.
