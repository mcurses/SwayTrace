import React, { useCallback, useEffect, useRef, useState } from 'react';
import { tokens } from './theme';

/**
 * E33.2 — docked tabbed sidebar used by the editor for its right-
 * hand tool tray (Inspector / Layers / Track Settings / Sprites).
 *
 * Not a generalisation of `PanelSlot`. PanelSlot is for sparse
 * corner-anchored HUD pieces that come and go; Sidebar is a
 * full-height structural column with a tab strip and a single
 * visible content pane. Editing wants information density and
 * predictable docking, racing doesn't — keeping these two distinct
 * primitives is intentional.
 *
 * The component is uncontrolled re: width by default — it stores
 * its own current px. Pass `width` to fix it; pass `onResize` to be
 * notified when the user drags the handle.
 */

export type SidebarSide = 'left' | 'right';

export interface SidebarTab {
    id: string;
    label: string;
    node: React.ReactNode;
}

export interface SidebarProps {
    side: SidebarSide;
    tabs: SidebarTab[];
    activeTabId: string;
    onTabChange: (id: string) => void;
    /** Initial width in px (default 320). */
    initialWidth?: number;
    minWidth?: number;
    maxWidth?: number;
    /** Fires with the current px every time the user finishes a drag. */
    onResize?: (px: number) => void;
    /** Top edge to clear (e.g. an ActionBar in TC). Default 0. */
    topOffset?: number;
}

const DEFAULT_WIDTH = 320;
const MIN_WIDTH_DEFAULT = 200;
const MAX_WIDTH_DEFAULT = 640;
const HANDLE_PX = 6;

export function Sidebar(props: SidebarProps): React.ReactElement {
    const {
        side,
        tabs,
        activeTabId,
        onTabChange,
        initialWidth = DEFAULT_WIDTH,
        minWidth = MIN_WIDTH_DEFAULT,
        maxWidth = MAX_WIDTH_DEFAULT,
        onResize,
        topOffset = 0,
    } = props;

    const [width, setWidth] = useState(initialWidth);
    const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

    const onPointerMove = useCallback((e: PointerEvent) => {
        const drag = dragStateRef.current;
        if (!drag) return;
        const dx = e.clientX - drag.startX;
        // Dragging the inner-edge handle: on a RIGHT sidebar moving
        // left grows the panel (-dx); on a LEFT sidebar moving right
        // grows it (+dx).
        const next = side === 'right'
            ? drag.startWidth - dx
            : drag.startWidth + dx;
        const clamped = Math.min(maxWidth, Math.max(minWidth, next));
        setWidth(clamped);
    }, [side, minWidth, maxWidth]);

    const onPointerUp = useCallback(() => {
        if (!dragStateRef.current) return;
        dragStateRef.current = null;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        onResize?.(width);
    }, [onPointerMove, onResize, width]);

    useEffect(() => () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
    }, [onPointerMove, onPointerUp]);

    const beginDrag = (e: React.PointerEvent) => {
        dragStateRef.current = { startX: e.clientX, startWidth: width };
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
    };

    const active = tabs.find((t) => t.id === activeTabId) ?? tabs[0];

    const containerStyle: React.CSSProperties = {
        position: 'fixed',
        top: topOffset,
        bottom: 0,
        width,
        display: 'flex',
        flexDirection: 'column',
        background: tokens.panelBg,
        color: '#e0e0e0',
        borderLeft: side === 'right' ? '1px solid rgba(255,255,255,0.08)' : undefined,
        borderRight: side === 'left' ? '1px solid rgba(255,255,255,0.08)' : undefined,
        pointerEvents: 'auto',
        zIndex: 30,
        ...(side === 'right' ? { right: 0 } : { left: 0 }),
    };

    const tabStripStyle: React.CSSProperties = {
        display: 'flex',
        gap: 2,
        padding: '6px 6px 0 6px',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        overflowX: 'auto',
        flexShrink: 0,
    };

    const tabBtnStyle = (isActive: boolean): React.CSSProperties => ({
        padding: '6px 10px',
        fontSize: 11,
        fontFamily: 'inherit',
        background: isActive ? 'rgba(60, 120, 200, 0.35)' : 'transparent',
        border: isActive ? '1px solid rgba(80, 140, 220, 0.6)' : '1px solid transparent',
        borderRadius: 4,
        color: isActive ? '#fff' : '#bbb',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
    });

    const contentStyle: React.CSSProperties = {
        flex: '1 1 auto',
        overflowY: 'auto',
        padding: 8,
    };

    const handleStyle: React.CSSProperties = {
        position: 'absolute',
        top: 0,
        bottom: 0,
        width: HANDLE_PX,
        cursor: 'col-resize',
        background: 'transparent',
        ...(side === 'right' ? { left: -HANDLE_PX / 2 } : { right: -HANDLE_PX / 2 }),
    };

    return (
        <div data-sidebar={side} style={containerStyle}>
            <div role="tablist" style={tabStripStyle}>
                {tabs.map((t) => (
                    <button
                        key={t.id}
                        role="tab"
                        aria-selected={t.id === active?.id}
                        style={tabBtnStyle(t.id === active?.id)}
                        onClick={() => onTabChange(t.id)}
                    >
                        {t.label}
                    </button>
                ))}
            </div>
            <div style={contentStyle}>
                {active?.node}
            </div>
            <div
                data-sidebar-handle="true"
                style={handleStyle}
                onPointerDown={beginDrag}
            />
        </div>
    );
}

export default Sidebar;
