import React from 'react';

/**
 * E32 — eight-corner panel anchor system. Every HUD/editor panel sits
 * inside one of these slots; the slot owns the `position: fixed`
 * corner offset and stacks its children with flex so panels in the
 * same corner never overlap each other.
 *
 *   TL --- TC --- TR
 *   |              |
 *   ML            MR
 *   |              |
 *   BL --- BC --- BR
 *
 * Slots set `pointer-events: none` so the corner region doesn't steal
 * mouse input from the canvas; each direct child is wrapped in a
 * `pointer-events: auto` div so the panel itself catches its own
 * clicks. Callers therefore don't need to remember `pointer-events`
 * per panel — the slot handles it.
 */

export type PanelAnchor =
    | 'TL' | 'TC' | 'TR'
    | 'ML' | 'MR'
    | 'BL' | 'BC' | 'BR';

interface PanelSlotProps {
    anchor: PanelAnchor;
    /** Pixels between stacked children. Default 8. */
    gap?: number;
    /** Pixels of padding from the screen edge. Default 16. */
    edge?: number;
    /**
     * S63.10 — children only show something (toasts): clicks pass through
     * them to whatever is underneath instead of being caught.
     */
    passThrough?: boolean;
    children?: React.ReactNode;
}

const EDGE_DEFAULT = 16;
const GAP_DEFAULT = 8;

function anchorStyle(anchor: PanelAnchor, edge: number): React.CSSProperties {
    switch (anchor) {
        case 'TL': return { top: edge, left: edge, alignItems: 'flex-start' };
        case 'TC': return { top: edge, left: '50%', transform: 'translateX(-50%)', alignItems: 'center' };
        case 'TR': return { top: edge, right: edge, alignItems: 'flex-end' };
        case 'ML': return { top: '50%', left: edge, transform: 'translateY(-50%)', alignItems: 'flex-start' };
        case 'MR': return { top: '50%', right: edge, transform: 'translateY(-50%)', alignItems: 'flex-end' };
        case 'BL': return { bottom: edge, left: edge, alignItems: 'flex-start' };
        case 'BC': return { bottom: edge, left: '50%', transform: 'translateX(-50%)', alignItems: 'center' };
        case 'BR': return { bottom: edge, right: edge, alignItems: 'flex-end' };
    }
}

export function PanelSlot({ anchor, gap = GAP_DEFAULT, edge = EDGE_DEFAULT, passThrough = false, children }: PanelSlotProps) {
    const outer: React.CSSProperties = {
        position: 'fixed',
        display: 'flex',
        flexDirection: 'column',
        gap,
        pointerEvents: 'none',
        ...anchorStyle(anchor, edge),
    };

    // Flatten + skip falsy children so callers can `{cond && <Panel/>}`
    // without an empty wrapper sneaking into the stack.
    const items = React.Children.toArray(children).filter(Boolean);

    return (
        <div data-panel-slot={anchor} style={outer}>
            {items.map((child, i) => (
                <div key={i} style={{ pointerEvents: passThrough ? 'none' : 'auto' }}>
                    {child}
                </div>
            ))}
        </div>
    );
}

export default PanelSlot;
