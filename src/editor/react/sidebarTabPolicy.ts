import { EditorTool } from '../editorChromeTypes';

/**
 * E33.3 — pure decision for "what tab should the sidebar show after
 * this tool change?" Lives in its own module so the test doesn't
 * pull in `@mantine/core/styles.css` (which jest's CJS transform
 * can't parse) via EditorChromeAdapter.
 *
 * Rules:
 *   - Switching INTO Decor → jump to Sprites tab.
 *   - Switching OUT OF Decor → restore the last non-Sprites tab.
 *   - Any other tool→tool transition → no tab change.
 */

export type SidebarTabId = 'inspector' | 'layers' | 'track' | 'sprites';
export type NonSpriteTabId = 'inspector' | 'layers' | 'track';

export function computeSidebarTabAfterToolChange(
    prevTool: EditorTool,
    nextTool: EditorTool,
    currentTabId: SidebarTabId,
    previousNonSpriteTab: NonSpriteTabId,
): Partial<{ sidebarTabId: SidebarTabId; previousNonSpriteTab: NonSpriteTabId }> {
    if (nextTool === 'decor' && prevTool !== 'decor') {
        const remembered: NonSpriteTabId = currentTabId === 'sprites' ? previousNonSpriteTab : currentTabId;
        return {
            sidebarTabId: 'sprites',
            previousNonSpriteTab: remembered,
        };
    }
    if (prevTool === 'decor' && nextTool !== 'decor') {
        return { sidebarTabId: previousNonSpriteTab };
    }
    return {};
}
