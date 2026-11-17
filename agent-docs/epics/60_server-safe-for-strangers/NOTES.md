# E60 — Notes

## Why

Max 2026-11-17: the goal is that strangers can play without much effort. The review found
that the server trusts every caller. This epic is stage 2 of the approved plan.

## Key design points

- **Session key.** The session id stays client-generated (works before the server answers)
  and stays public as a display id. The credential is a separate random key, issued on first
  claim (`POST /session/:id/claim`), stored as a sha256 hash in `sessions.keyHash`, kept by the
  client in sessionStorage next to the id. Trust on first use: the client claims before it
  opens its socket, so the id is not public before it is claimed. Rows written before this
  epic have no key and can be claimed once.
- **Transport of the key.** REST: header `x-session-key` (the unload beacon cannot set
  headers, so `POST /session/:id` also accepts `sessionKey` in the body). Socket:
  `?session=<id>&key=<key>` at connect. The key therefore appears in the proxy access log;
  accepted for a hobby server, noted in DEPLOY.md.
- **Socket identity.** The server binds the session to the socket at connect and overwrites
  `PlayerState.id` and lap-finish `playerId` with it. Room routing: the frame's room id counts
  only if the room exists and the session is a member; otherwise the socket's private room
  (its own session id).
- **Presence.** One rule: a room member with no live socket for longer than the grace period
  is removed through the ordinary leave path. A sweep over all rooms applies it, so it also
  covers members who joined over REST and never connected, and rooms restored after a restart.
- **Lap lower bound.** The server knows the centre line of shared tracks; lower bound =
  length / a generous top speed. Unknown tracks fall back to the global floor.
- Pure helpers live in `src/server/*.ts` with unit tests; `server.ts` only wires them.

## Deviations / follow-ups

(filled in during the epic)

## S60.2 as built (2026-11-17)

- `POST /session/:id/claim`: valid key presented -> `{ok}`; unclaimed id -> `{ok, key}`; otherwise 409.
  Only the sha256 of the key is stored (`sessions.keyHash`). A row from before keys existed can be
  claimed once by whoever comes first.
- `requireSession` guards session GET/POST, best-lap, room create/join/leave/settings/track and
  race start/abort. Key travels as `x-session-key`; the unload beacon puts it in the body.
- A claimed session with nothing saved still reads as 404, so a first visit looks as it did before.
- Client: `src/net/SessionKey.ts` confirms the key once per page load (shared by the REST client and
  the socket). On 409 it drops the stored id; the current page runs without a key until reload.
- Known limits: if the server's database is reset while a page is open, that page's calls get 401
  until it is reloaded. The socket does not yet check the key (S60.3).
- The two 401s the two-player probe logs are the anonymous track auto-publish (sign-in required),
  not session keys; that prompt is a Stage 3 item.
- Tests of the API use `src/server/testing/keyedFetch.ts`, which claims and sends keys like the client.
