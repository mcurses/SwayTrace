# Finding — car has no daytime shadow on its own layer (reported 2026-06-28)

**Status:** FIXED in E50 (2026-06-29). Solution below; original diagnosis kept for context.

## Fix shipped (E50)

`src/render/carContactShadow.ts` — pure `carContactShadow(carRenderLayer,
receiverLayer, carZ)` → `{ cast, height }`: the car casts a contact shadow ONLY
on its own (rounded) render layer, height `CAR_SHADOW_HEIGHT (=25) + max(0,carZ)`.
`CAR_SHADOW_HEIGHT` (geometry.ts) is sized so the offset (`height/elevation`)
clears the ~27u car half-length even at the highest midday elevation (~40u at
noon → ~208u at dusk, lengthening with the sun like other shadows).

`drawShadowsForReceiver` now routes the car through this helper (own layer only —
no downward projection onto lower layers; a solid bridge occludes the sun below,
and that projection was the detached/displaced shadow). `drawShadowsForOneRamp`
uses the same `CAR_SHADOW_HEIGHT` so flat / ramp / bridge match. Mountains and
chunks still project down — only the car changed. Fills still go through
`ShadowMask` (E49). Verified: probe 31 (shadow 74 lum darker than the lit side,
frame.png shows an attached drop shadow), probe 29 control (off-ramp car casts on
its own layer only), 9 unit tests, no regression across the shadow/parity probe
suite.

## Symptom (user report)

Driving in daylight:
- On the flat base layer (layer 0): the car casts **no shadow at all**.
- On a ramp: the car's shadow is thrown **detached** from the car, "as if it
  were already on layer 1".
- On top of a bridge (layer ≥ 1): the shadow **reappears**.
- Driving back down: no shadow again on the lower layer.

## Root cause (confirmed in code, 2026-06-28)

There is **no dedicated car contact/drop shadow**. The only daytime car
shadow is the receiver-projection in `ShadowRenderer.drawShadowsForReceiver`
(flat layers) and the contact shadow in `drawShadowsForOneRamp` (ramps).

The receiver projection casts a caster onto a receiver layer `L` with height:

```
heightUnits = (carLayer - L) * HEIGHT_PER_LAYER + CAR_HEIGHT + carZ
```

with `HEIGHT_PER_LAYER = 50` (in `src/render/geometry.ts` — the ShadowRenderer
comment saying "10" is STALE) and `CAR_HEIGHT = 1.5`. Shadow offset on the
receiver = `heightUnits * (sin(angle)/elevation, -cos(angle)/elevation)`.

So the shadow length is dominated by **how many layers the car is ABOVE the
receiver**:

| car position | receiver L | heightUnits | offset (elev≈0.5) | result |
|---|---|---|---|---|
| flat layer 0 | 0 | `0*50 + 1.5` = **1.5** | ~3u | invisible — "no shadow" |
| on bridge layer 1 | 0 | `1*50 + 1.5` = **51.5** | ~100u | big shadow on layer 0 below |
| on ramp (renderLayer 0→1, E47) | 0 | grows 1.5→51.5 | grows | a detached shadow that slides away |

The car's own-layer contact term is just `CAR_HEIGHT = 1.5` (~3u offset, ≈0 at
high sun per P020's noon elevation 0.12–0.62) — negligible. So:

- **Flat layer 0:** nothing below to project onto; own-layer contact ≈ 0 →
  no visible shadow.
- **Bridge:** the car projects a *large* shadow DOWN onto layer 0 (51.5u) →
  "shadow is back" (it's actually on the road below, ~100u offset).
- **Ramp:** `renderLayer` rises smoothly (E47); wherever `carOnRamp`
  (`rampHiForPoint`, E48.2) does NOT suppress the receiver pass — notably the
  ramp foot/exit boundary where the car isn't yet/anymore inside a ramp
  polygon but its renderLayer is already > 0 — the receiver pass projects a
  growing detached shadow onto layer 0. Inside the ramp polygon, E48's contact
  shadow draws on the warp (short, attached), so the detachment is a
  *transition-zone* artifact at the ramp boundary.

## The fix direction

Add a dedicated **car contact/drop shadow on the car's CURRENT layer** —
small, attached, offset by the sun direction at a fixed low height — rendered
on the layer the car is driving on, independent of the "project onto lower
layers" mechanism. Every car should always have a ground shadow on its own
surface (flat, ramp, or bridge).

Open design questions for whoever picks this up:
- Keep the existing **lower-layer projection** (car-on-bridge casting onto the
  road below)? It's arguably wrong physically (a solid bridge already occludes
  the sun from the road below, so the car wouldn't add a shadow there), but the
  user currently reads it positively as "my shadow". Decide: keep, remove, or
  gate on whether the bridge actually lets light through.
- Unify with E48's ramp contact shadow (height `CAR_HEIGHT + carZ`) so the
  flat / ramp / bridge contact shadow is ONE consistent component instead of
  three code paths. The ramp pass already draws a contact shadow; the flat
  receiver pass should draw an equivalent one on the car's own layer; the
  transition-zone detachment then disappears because the own-layer contact
  shadow is always present and the lower-layer projection (if kept) is clearly
  secondary.
- Route any new caster fills through `ShadowMask` (E49 monotonic-darken
  contract) so the contact shadow can't reintroduce a winding-cancel hole.

## Verification when fixed

- A probe that parks the car on flat layer 0, on a ramp (entry/mid/exit), and
  on a bridge, under a fixed sun, and asserts a shadow pixel exists adjacent to
  the car at ALL positions (offset in the sun direction), attached (within ~1
  car length of the body), at every layer.
- Drive road→ramp→bridge→ramp→road and assert the shadow never detaches
  (no jump in shadow-to-car distance across the transition).
- Existing shadow probes (11/13/14/24/27/28/29/30) stay green.
