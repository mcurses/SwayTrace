# Notes — Epic 01: cleanup-and-gates

## Story 1.5 risk

`strict: true` will likely surface a wave of errors. The Score.test.ts failures may be partially symptomatic of loose types elsewhere. If fallout is unmanageable in one pass, file follow-up stories rather than fudging with `any`.

## Story 1.4 — minimal ESLint config

Don't go overboard. Recommended preset + no enforced style (Prettier territory). The goal is to catch obvious bugs, not to start a style war.

## Story 1.2 — asset inventory (2026-05-20)

Files in `src/assets/` ≥ 500 KB:

| File | Size |
|------|------|
| `jungle_mid_tile.png` | 4.4 MB |
| `jungle_bottom_tile.png` | 4.3 MB |
| `jungle_bottom.png` | 3.9 MB |
| `jungle_med.png` | 3.9 MB |
| `jungle_top_tile.png` | 3.9 MB |
| `jungle_bottom2.png` | 3.4 MB |
| `stars2.jpg` | 2.8 MB |
| `starfield-tile.png` | 1.2 MB |
| `starfield-tile2.png` | 956 KB |
| `starfield-tile3.png` | 936 KB |
| `starfield-tile-loDens.png` | 652 KB |
| **Total ≥500KB** | **~30 MB** |

`.DS_Store` files were already gitignored. Removed stale copies from disk (`./`, `src/`, `src/assets/`, `dist/assets/`) — webpack's CopyWebpackPlugin was bundling them.

PNG → webp conversion deferred. Filing as a future patch — would cut the bundle roughly in half without code changes.
