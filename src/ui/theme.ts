/**
 * E64 — the one look of SwayTrace's UI.
 *
 * Every card, pill, panel and HUD text takes its colours, border, radius and
 * fonts from here, so a card looks the same in the menu, the track manager,
 * the community list, the results, the first-run card and the editor's
 * dialogs. Both Mantine providers (the menu's in `mount.tsx`, the editor's in
 * `EditorChromeAdapter.tsx`) use `appTheme`; hand-styled elements use
 * `tokens` and the font constants.
 */
import { Badge, Card, createTheme, MantineColorsTuple } from '@mantine/core';

/**
 * The game's display font, for HUD numbers, result headings and card titles.
 * Orbitron is loaded by `index.html`; the stack falls back to a monospace
 * family when it is not available. Body text stays the UI font.
 */
export const DISPLAY_FONT = "'Orbitron', 'SF Mono', 'Menlo', 'Consolas', monospace";

/** Mantine's UI font, for hand-styled body text. */
export const UI_FONT = 'var(--mantine-font-family)';

/**
 * Mantine's dark palette with a slight blue tint, so Mantine surfaces (menu,
 * dialogs, cards) are the same family as the panels drawn over the game.
 * Index 7 is the dialog body, 6 the input fill, 4 the border.
 */
const DARK: MantineColorsTuple = [
    '#c9cbd1', '#a9acb5', '#82868f', '#62666f', '#40434b',
    '#353840', '#2b2e35', '#1f2127', '#191a1f', '#121317',
];

export const tokens = {
    /** Cards and panels, both over the game and inside the menu. */
    cardBg: 'rgba(24, 26, 32, 0.94)',
    /** Panels docked over the game (editor sidebars, tool palettes). */
    panelBg: 'rgba(20, 22, 28, 0.92)',
    /** The menu and dialog body. */
    dialogBg: 'var(--mantine-color-dark-7)',
    borderColor: 'rgba(255, 255, 255, 0.14)',
    border: '1px solid rgba(255, 255, 255, 0.14)',
    radius: 8,
    pillRadius: 999,
    shadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
    text: '#e8eaf0',
    textDim: 'rgba(232, 234, 240, 0.65)',
    accent: 'var(--mantine-color-blue-filled)',
    /** A best lap, your own row in standings. */
    gold: 'rgb(255, 214, 102)',
    /** Ahead / faster. */
    good: 'rgb(120, 220, 140)',
    /** Behind / slower. */
    bad: 'rgb(235, 130, 130)',
    /** Something is wrong (offline banner). */
    alertBg: 'rgba(160, 40, 40, 0.88)',
    /** Mantine's focus ring, for elements that are not Mantine components. */
    focusClass: 'mantine-focus-auto',
} as const;

/** What a pill says about its subject; the same tone looks the same everywhere. */
export type PillTone = 'neutral' | 'accent' | 'good' | 'warn' | 'danger' | 'community';

export const PILL_COLOR: Record<PillTone, string> = {
    neutral: 'gray',
    accent: 'blue',
    good: 'green',
    warn: 'yellow',
    danger: 'red',
    community: 'grape',
};

export const appTheme = createTheme({
    primaryColor: 'blue',
    colors: { dark: DARK },
    defaultRadius: 'md',
    focusRing: 'auto',
    headings: { fontFamily: DISPLAY_FONT },
    components: {
        Badge: Badge.extend({ defaultProps: { variant: 'light', radius: 'xl' } }),
        Card: Card.extend({
            defaultProps: { radius: 'md', withBorder: true },
            styles: { root: { backgroundColor: tokens.cardBg, borderColor: tokens.borderColor } },
        }),
    },
});
