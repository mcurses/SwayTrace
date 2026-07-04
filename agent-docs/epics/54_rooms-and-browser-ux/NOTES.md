# E54 — Notes

## Why

"How do you host, how do you join, how do you browse existing servers, how do you set settings
for your own server" — the user's polish list, verbatim. Depends on E52 (push channel,
reconnect grace) and E53 (race status in the browser, race-aware host migration).

## Key design points

- Host migration > room close: a playtest room dying because the host's phone locked is the
  worst first impression. Deterministic longest-present rule, server-side.
- Rooms in sqlite reuses E28 store patterns — no new infra.
- `carPolicy` is defined here but ENFORCED in E55 (kept separate so this epic stays transport/
  UX-shaped).
- `?room=` mirrors the proven `?track=` param.
