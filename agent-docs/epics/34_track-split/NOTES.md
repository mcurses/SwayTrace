# E34 Notes

Source: two-agent refactor plan (plan-subagent for Track.ts). See
also E35 / E36 / E37 — same burn, sequenced.

## Order rationale
- Pure helpers (S34.1) first — they're test-able + reusable.
- Layer geometry next — testable in isolation, no rendering coupling.
- Street lamps + render state + terrain in any order (orthogonal).
- Lighting bake LAST so the earlier interface stabilisations clarify
  what the bake actually needs from Track.

## Contracts E35 will consume
- `track.lighting.getCanvasForLayer(layer): HTMLCanvasElement | null`
- `track.lighting.getWorldRect(): {x,y,w,h}`
- `track.lighting.getLastBakeMs(): number`
