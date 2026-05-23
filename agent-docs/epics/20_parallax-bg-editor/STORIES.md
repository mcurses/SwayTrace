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

- [ ] `EditorState.backgroundLayers: BackgroundLayer[]` with
  `addBackgroundLayer / removeBackgroundLayer / updateBackgroundLayer
  / reorderBackgroundLayer` helpers.
- [ ] `TrackBundle.backgroundLayers?: BackgroundLayer[]` (optional
  for legacy compat). Round-trips through `toBundle` / `fromBundle`.
- [ ] Migration (user pick 6c): when loading a bundle with
  `bundle.background` set but `bundle.backgroundLayers` absent,
  auto-convert: fill `backgroundLayers` from the named preset
  (`'starField'` / `'jungle'`) so old tracks still look right.
  Emit a one-time toast via `showToast` like "Migrated background
  to editable layers". After migration the string field is unused
  but left on the bundle for one release (see Out of scope).
- [ ] Migration: existing `deepBackground` becomes an entry in
  `backgroundLayers` at load time; the field stays on bundle for
  one release as deprecated, then gets removed in a follow-up.

## Story 20.2 — Renderer integration

- [ ] `WorldRenderer` reads `track.backgroundLayers` (forwarded via
  Game) and, in the per-layer composite pass, treats each
  `BackgroundLayer` as another layer to paint at its declared
  `layer`. Negative-layer factors are < 1, so backgrounds
  naturally sit "behind".
- [ ] `'solid'` rendering: at the per-layer transform,
  `fillRect(visible-world-rect, color)` — that's it.
- [ ] `'pattern'` rendering: reuse the tiled `drawImage` loop from
  the legacy `Background.drawParallaxLayer`, but at the per-layer
  factor instead of the legacy `z`. Sprite resolution flows
  through the existing sprite cache.
- [ ] Hidden layers (`visible: false`) skip the paint.

## Story 20.3 — Editor: Background Layers panel

- [ ] New collapsible "Background layers" group inside the React
  Inspector's Track Settings section.
- [ ] List view: each entry shows layer number, a small swatch /
  thumbnail, kind toggle (solid/pattern), visibility eye, and a
  drag-handle for reorder. Mantine `DragDropContext` from
  `mantine-datatable` already in deps.
- [ ] Per-entry inline editor:
  - Layer: `NumberInput` `[-100, 0]`.
  - Kind: `SegmentedControl` `['solid', 'pattern']`.
  - Solid: Mantine `ColorInput`.
  - Pattern: sprite picker (text input + dropdown of cached
    sprite URLs from the existing sprite palette). Accepts any
    `<img>`-loadable URL (png / webp / jpg).
  - Tile scale: `Slider` `[0.25, 4]` step `0.25` (pattern only).
  - Alpha: `Slider` `[0, 1]` step `0.05` (both kinds).
- [ ] Add button at the bottom: defaults to `{ kind: 'solid',
  color: '#000000', layer: −10, visible: true }`.
- [ ] Delete button per row (with confirm when >0 entries become
  empty — "Reset to plain black background?").

## Story 20.4 — Presets become starter templates

- [ ] "Load preset" dropdown in the Background Layers panel —
  picking `starField` writes the preset's 3 layers as actual
  `BackgroundLayer` entries the user can then edit.
- [ ] The hard-coded paths in `BACKGROUND_IMAGE_SOURCES` survive as
  a "starter sprite catalogue" the sprite picker reads from.
- [ ] Eventually (post-E20) `BackgroundData.ts` can be deleted
  outright. Leave that to a cleanup patch — not in scope here.

## Story 20.5 — Round-trip + edge tests

- [ ] Save a track with 5 layers (3 patterns + 2 solids), reload,
  assert all fields preserved.
- [ ] Load a legacy `'starField'` bundle (no `backgroundLayers`),
  assert it renders identically to today and the editor panel
  shows the 3 preset entries.
- [ ] Load a track with `deepBackground` set, no
  `backgroundLayers`: assert deep-bg migrates into the list and
  renders the same.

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
