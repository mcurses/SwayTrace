# Epic 05: Track sharing

Server endpoints to publish and fetch tracks. Share-URL scheme. Client UI to publish a local track and load a shared one.

**Findings Reference:** `findings/audit-2026-05.md` Part 1 ("Track upload/sharing — zero server infrastructure").

## Story 5.1 — Server storage endpoints

**As a** player
**I want** POST and GET endpoints for tracks on the game server
**So that** I can publish a track and someone else can fetch it by ID

### Acceptance Criteria
- [ ] `POST /tracks` accepts a track bundle (the same JSON `Serializer` produces), returns `{ id: "<slug>", url: "..." }`
- [ ] `GET /tracks/:id` returns the bundle
- [ ] Storage: simple file-based in `~/.swaytrace/tracks/` (no DB yet); document path in NOTES.md
- [ ] Server validates bundle shape before storing
- [ ] Build, typecheck, tests pass

## Story 5.2 — Share-URL scheme

**As a** player
**I want** a clean URL like `https://cars.puhoy.net/?track=<id>` that loads a specific track
**So that** I can share a link

### Acceptance Criteria
- [ ] Client reads `?track=<id>` on startup, fetches the bundle, loads it into the editor / play view
- [ ] If track doesn't exist, friendly error in UI; falls back to default track
- [ ] Build, typecheck, tests pass

## Story 5.3 — Publish UI

**As a** player editing a track
**I want** a "Publish" button that POSTs the current track and copies the share URL to clipboard
**So that** I can share without leaving the editor

### Acceptance Criteria
- [ ] Button visible in `TrackManagerOverlay.tsx` (or editor toolbar)
- [ ] Click → POST → toast with copied URL
- [ ] Error states handled (offline, server error)

## Story 5.4 — Browse shared tracks (minimal)

**As a** player
**I want** to see a list of recently-shared public tracks
**So that** there's something to discover beyond your own URL collection

### Acceptance Criteria
- [ ] `GET /tracks` returns a list of `{id, name, createdAt}` (last 50)
- [ ] Client lists them in `TrackManagerOverlay` under a "Community" tab
- [ ] Click → load
- [ ] **Out of scope:** voting, search, moderation — those are follow-ups
