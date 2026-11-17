/**
 * E64.2 — the game's two font families, in a module with no imports so the
 * canvas renderers can use it without pulling in React or Mantine.
 *
 * DISPLAY_FONT is for HUD numbers, result headings and card titles. Orbitron
 * is loaded by `index.html`; the stack falls back to a monospace family when
 * it is not available. Body text stays the UI font.
 */
export const DISPLAY_FONT = "'Orbitron', 'SF Mono', 'Menlo', 'Consolas', monospace";

/** Mantine's UI font, for hand-styled body text. */
export const UI_FONT = 'var(--mantine-font-family)';
