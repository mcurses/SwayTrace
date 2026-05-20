# Notes — Epic 05: track-sharing

## Why this feature is E05 (last)

It's a green-field feature added on top of clean architecture. Doing it before the refactor would mean piling it into a server that's a dumb relay and a client where Game.ts is a god object. By doing it after E00-E04, the endpoints live in a real server and the client wiring uses the unified state pipe.

## Minimal storage

File-based on disk is fine for now. Document `~/.swaytrace/tracks/` in CLAUDE.md when E05 starts. A future epic could swap for SQLite if volume warrants.
