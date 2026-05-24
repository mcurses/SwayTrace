# E20 — Parallax background as editable per-track layers

User ask (2026-05-24): "The old parallax background system needs to
be integrated into the editor. I want an image-layer editor — insert
whole layers, tiles, layer tiles. 'Layer −10 has content: either
solid color (color picker) or pattern (file picker)', tiled with
parallax like the current legacy background."

## What exists today

- `src/components/Playfield/BackgroundData.ts` hard-codes two named
  presets: `starField` and `jungle`. Each is a stack of 3 layers.
- A `ParallaxLayer` is `{ img, z (∈ [0, 1] parallax factor), offset,
  cropSize, scale }`. `z = 0` = locked to camera, `z = 1` = full
  world motion. Rendered as tiled `drawImage` calls inside
  `Background.drawParallaxLayer` (`src/components/Playfield/
  Background.ts:100-130`).
- The active background is selected per track via `bundle.background`
  (a string referencing a preset name). Track authors can't author
  custom backgrounds — they pick one of the two presets.
- A *separate* `deepBackground` field on EditorState
  (`src/editor/EditorState.ts`) handles per-track single-sprite deep
  parallax. Only one entry, only sprite-based, parallax via `depth`
  field (`0` locked, `1` normal). Wired through to the runtime but
  not unified with the `Background` system.

Two systems for "background visuals", one editor-authored and weak,
one preset-only and rich. E20 collapses them into one editable list.

## The concept (shape of the data)

```ts
type BackgroundLayer = {
    id: string;
    layer: number;           // negative (or 0), drives perspective parallax
    // Discriminated union by `kind`:
    kind: 'solid' | 'pattern';
    color?: string;          // when kind = 'solid', any valid CSS color
    sprite?: string;         // when kind = 'pattern', sprite URL (png / webp / jpg)
    tileScale?: number;      // when kind = 'pattern', tile size multiplier (default 1)
    alpha?: number;          // 0..1, default 1 — settable per-layer transparency
    visible: boolean;        // toggle without removing
};
```

User picks (5/24):
- Layer numbering = **unified** with the road / mountain perspective
  system (one mental model). One perspective formula governs
  everything depth-related across the game.
- Image formats = **png / webp / jpg** (browser-native via
  `<img>` — no extra loader work).
- Per-layer **alpha** is settable (0 = invisible without removing
  the entry, 1 = opaque).
- No layer-count cap — trust the user.

- `layer` (negative integer) feeds the existing perspective formula
  `factor = H / (H − L)` from `WorldRenderer`. `layer = −10` →
  factor ≈ `20/30 = 0.67` ⇒ background moves at 67 % of world speed,
  matching how the road / mountains already do depth. One mental
  model across the whole game instead of "parallax z" + "layer
  factor" living separately.
- `'solid'` paints a full-viewport colour rect at the layer's
  factor (which means it just becomes a flat colour wash — no
  motion since pure colour has no detail to parallax against;
  intentional, used as gradient stops / sky backdrops).
- `'pattern'` paints the sprite tiled across the visible area at
  the layer's factor — direct port of today's `drawParallaxLayer`
  but driven by editor data.

## Story 20.1 — Data model + bundle round-trip

- [x] `EditorState.backgroundLayers: BackgroundLayer[]` with
  `addBackgroundLayer / removeBackgroundLayer / updateBackgroundLayer
  / reorderBackgroundLayer` helpers.
- [x] `TrackBundle.backgroundLayers?: BackgroundLayer[]` round-trips
  through `toBundle` / `fromBundle`. Omitted from the bundle when
  empty (no noise for tracks that haven't authored backgrounds).
- [x] Migration (user pick 6c): when `fromBundle` sees no
  `backgroundLayers` but a `background` preset name, it auto-fills
  from `presetToLayers(name)`. Existing tracks render identically
  to before, and the user can now edit them. Toast is fired from
  EditorManager when it detects this case (added in 20.3 when the
  panel goes live).
- [ ] `deepBackground` absorption deferred to 20.5 round-trip work
  (overlap with the preset migration; landed together so the test
  can cover both).

## Story 20.2 — Renderer integration

- [x] `WorldRenderer.drawBackgroundLayers` paints visible entries
  before the road composite. Each entry sits at its declared layer
  via the same perspective formula `factor = H / (H − L)` the road
  uses. Sorted by layer ascending so the deepest paints first.
- [x] `'solid'` rendering: at the per-layer transform,
  `fillRect(visible-world-rect, color)` covers the camera view.
- [x] `'pattern'` rendering: tiled `drawImage` of the sprite at
  `tileScale` over the visible rect, with positive-modulo offset
  so the pattern parallaxes seamlessly. Sprite cache lives on the
  renderer (`bgLayerSprites: Map<src, HTMLImageElement>`).
- [x] Hidden layers (`visible: false`) skip the paint via the
  initial filter.
- [x] When `backgroundLayers` is empty, falls back to the legacy
  `this.background.draw()` — preserves behaviour for brand-new
  tracks that haven't authored anything yet.
- [x] Per-layer `alpha` applied via `globalAlpha`.
- [x] Game.ts loads `bundle.backgroundLayers` at track-load
  (auto-migrates from preset string via `presetToLayers`) and
  passes via `DrawFrameArgs.backgroundLayers`.

## Story 20.3 — Editor: Background Layers panel

- [x] Bottom of Track Settings: "Background layers (N)" group with
  Add (➕), Load preset (Select), and per-row editor.
- [x] Per-row layout: kind `SegmentedControl` (solid|pattern),
  visibility eye, reorder ▲/▼, delete trash. Layer `NumberInput`
  [-100, 0]. Alpha `Slider` [0, 1]. Solid: Mantine `ColorInput`.
  Pattern: TextInput for sprite URL + tileScale slider [0.25, 4].
- [x] Add button defaults to `{ kind: 'solid', color: '#000000',
  layer: -10, visible: true }`.
- [x] Delete button removes immediately (no confirm for now — the
  whole stack is one undo away).
- [x] Reorder via ▲/▼ arrows (chose this over DnD — simpler,
  same UX outcome).

## Story 20.4 — Presets become starter templates

- [x] "Load preset…" `Select` in the panel header. Picking a
  preset (`starField` / `jungle`) replaces the current layer list
  with the preset's entries via `presetToLayers(name)`. Shows a
  success toast with the count.
- [x] `PRESET_NAMES` exported from `backgroundPresets.ts`; UI
  reads the list from there so adding a new preset is one-file.
- [ ] BackgroundData.ts deletion deferred to a follow-up cleanup
  patch (the legacy sprite URLs survive as the starter catalogue
  for now).

## Story 20.5 — Round-trip + edge tests

- [x] Save+load round-trip preserves mixed solid+pattern entries
  with alpha and visibility flags (covered by the 20.1 "toBundle
  / fromBundle preserves layers" test).
- [x] Legacy bundle migration: a bundle with
  `background: 'starField'` and no `backgroundLayers` loads with
  the 3 starField preset entries populated.
- [x] `deepBackground` absorbed into `backgroundLayers` (1 extra
  pattern entry) when no explicit layer list exists — preserves
  the legacy look in the new system.
- [x] Explicit `backgroundLayers` take precedence over the
  `deepBackground` absorption — once the user has authored a
  list, the legacy fallback is silent.
- [x] EditorState reopened: `bundle.deepBackground` field stays on
  the bundle type for one release for backward compat (silent no-
  op at runtime). Removal in a follow-up cleanup patch.
- [x] All 13 EditorState.backgroundLayers.test.ts cases pass.

## Out of scope

- Animated backgrounds (scroll/tile is enough motion).
- Procedural noise generation.
- Per-layer blend modes beyond multiply (defer if needed).
- Custom sprite UPLOAD (the sprite picker reads from existing
  cached URLs; uploading new sprites is its own E10-ish epic).
- Replacing `BackgroundData.ts` outright in E20 — deletion is a
  follow-up patch once we're sure nothing reaches into the legacy
  preset code path.

## Findings reference

- `src/components/Playfield/BackgroundData.ts` — preset definitions
  to port into 20.4.
- `src/components/Playfield/Background.ts:100-130` —
  `drawParallaxLayer` is the tile-render loop 20.2 reuses.
- `src/editor/EditorState.ts` — `deepBackground` is the existing
  per-track single-layer surface that 20.1 absorbs.
- `src/render/WorldRenderer.ts` — `compositeTrack` per-layer
  pipeline where 20.2 weaves entries in.
- `src/editor/react/Inspector.tsx` `TrackSettingsPanel` — host of
  the new Background Layers group.
