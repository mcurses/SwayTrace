# Notes — Epic 05: track-sharing

## Why this feature is E05 (last)

It's a green-field feature added on top of clean architecture. Doing it before the refactor would mean piling it into a server that's a dumb relay and a client where Game.ts is a god object. By doing it after E00-E04, the endpoints live in a real server and the client wiring uses the unified state pipe.

## Minimal storage

File-based on disk is fine for now. Document `~/.swaytrace/tracks/` in CLAUDE.md when E05 starts. A future epic could swap for SQLite if volume warrants.

## Post-condition (2026-05-21)

### Architecture

- `server.ts` — three REST endpoints (`POST /tracks`, `GET /tracks/:id`, `GET /tracks`) backed by `~/.swaytrace/tracks/<id>.json`. Bundle validation mirrors `Serializer.validateBundle` plus name-length cap. Id pattern `^[a-z0-9]{8,32}$` prevents path traversal.
- `src/net/TrackSharingClient.ts` — three client functions (`fetchSharedTrack`, `publishSharedTrack`, `listSharedTracks`) + helpers (`isSharedTrackId`, `localIdForShared`). All swallow errors → return null so UI decides what to show.
- `Game.bootstrapSharedTrackFromUrl()` — reads `?track=<id>`, fetches once, caches under `shared_<id>` in localStorage, points the session at it.
- `TrackManagerOverlay` — Share button publishes the selected custom track + copies URL. Browse Community fetches the listing and adds a new `'community'` row type; loading one fetches the bundle and caches it as `shared_<id>`.
- `Integrations.isCustomTrack` extended to recognise the `shared_` prefix.

### Smoke test (2026-05-21)

Server on `PORT=3100`:

```
POST /tracks { name: "Smoke Test Track", ... }  ->  200 {"id":"xbfkzq13k4","url":"/?track=xbfkzq13k4"}
GET  /tracks/xbfkzq13k4                          ->  200 bundle
GET  /tracks                                     ->  200 [{ id, name, createdAt }]
POST /tracks { bad: "data" }                     ->  400 invalid bundle
GET  /tracks/ZZZ-invalid                         ->  400 invalid id
GET  /tracks/zzzz1234                            ->  404 not found
```

### Storage location

`~/.swaytrace/tracks/<id>.json`, one file per track. Auto-created on server boot. No DB; trivial to back up or wipe.

### What's not built (intentional, out of scope for E05)

- Voting / ratings / popularity sort
- Search / filter beyond what TrackManager already has
- Moderation / reporting / deletion of community tracks
- Authorship / authentication — anyone can publish anonymously
- Thumbnails for community rows (deferred to a patch if the community list grows)
