# E61 — Notes

- 2026-11-17: scaffolded from stage 3 of the 2026-11 review. Owner decisions (WASD, boost key,
  four-arrows cheat) are untouched; the controls card shows the bindings as they are.
- The recorded traces in `logs/*.json` are pose traces, not input traces, so they cannot pin the
  car path. The guard rail for this epic is a scripted-input golden test through `Car.update` and
  `Player.updateBoost`. It does not cover wall collision; nothing in this epic touches collision.
