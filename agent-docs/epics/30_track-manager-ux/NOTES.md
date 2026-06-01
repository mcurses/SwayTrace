# Epic 30 — notes

## What already exists

- `POST /tracks` accepts a bundle, returns `{id, url}` (server.ts).
- `GET /tracks` lists up to 50 shared tracks (id, name, createdAt).
- `GET /tracks/:id` fetches one.
- `TrackSharingClient.ts` already wraps all three.
- `TrackManagerOverlay.tsx` has "Save & Share" wired via
  `publishSharedTrack`. The list call exists too but the UI surface for
  "browse + download" isn't built yet.
- P090 hardened the endpoints (1 MB body cap, array length caps).

## What's missing

- No author attribution stored on shared tracks.
- No "Browse server" tab — discovery is invisible.
- No "Publish" button on local tracks — the existing flow is buried in
  the Save dialog.
- No share-URL clipboard helper after publish.

## How "author" reads later

We use the per-tab `sessionStorage` sessionId (E28) as the author. Two
tabs from the same user = two authors. That's intentional — we're not
adding accounts in this epic. If the user wants real accounts, that's
its own epic.

## Why no delete-mine in this scope

Authoring + deletion is mostly about the room/session model from E31
("a room I host can manage tracks I authored"). Deferring keeps E30
focused on the UX-only improvements.
