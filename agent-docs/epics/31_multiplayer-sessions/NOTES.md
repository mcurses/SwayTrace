# Epic 31 — notes

## Why server-side broadcast filter (not client filter)

E29.1 used a *client-side* trackId filter — every client sees every
broadcast and drops the ones that aren't theirs. That's fine for the
"phantom car on wrong track" bug (cosmetic).

E31's "truly private temp session" is a *correctness* requirement: a
random rando on the same trackId must not see me at all, ever, even
under packet capture. Server-side filtering is the only way to deliver
that. Cost: server keeps a `WeakMap<WebSocket, string>` of last
roomIds and short-circuits the broadcast loop.

## Why in-memory room registry (no sqlite)

Rooms are ephemeral by nature. A host disconnects → room closes. Server
restarts → all rooms vanish. That's a feature, not a bug — nobody wants
"join lobby from yesterday." Skip the sqlite migration cost.

P090 caps still apply via the request body parser. Add small extra
caps inside the room store (name ≤ 60, total rooms ≤ 50, participants
≤ 16) so a misbehaving client can't flood the map.

## What "host changes track" means visually

The non-host's client receives a `roomTrackChanged` poll result (via
periodic GET /rooms/:id) and calls `loadTrack(newTrackId)`. The car
respawns at the new track's start line, which is the same behaviour
as a manual track switch today. No animation.

## Edge case: host leaves while others are joined

`leaveRoom` on the host deletes the room from the map. Joiners polling
`/rooms/:id` next will get 404 → `RoomController` reverts them to their
own temp session. They keep playing on whichever track they last had.

## Edge case: roomId is its own sessionId by default

A client whose roomId is its own sessionId is effectively "alone in
its private room." The server's broadcast filter compares roomIds;
nobody else has this client's sessionId as their roomId, so no
forwarding happens. Truly private.

## Wire change summary

- Proto: `PlayerState.roomId = 22`
- Client: `NetworkController.setContext(trackId, carType, roomId)`
- Server: tracks `roomIdByWs`, filters broadcast by equality

## Probe constraint (carried from E29)

Two pages, two browser contexts. The visual-probe harness now passes
`browser` to each probe (`run({ page, outDir, browser })`) so we can
spawn the second context.
