import React, { ReactNode, useState } from 'react';

/**
 * E42.4 — slide-up drawer with a hamburger toggle in the top-left.
 * Houses the panels that would otherwise crowd the small-screen HUD
 * (SessionPanel, LeaderboardPanel, the track-manager open button).
 *
 * Design:
 * - Button is 48 × 48 (touch target ≥ 44 px).
 * - Drawer slides up from the bottom; full width, scrolls if its
 *   content is taller than the viewport minus the touch-control area.
 * - The toggle stays on-screen even when the drawer is open so the
 *   user can collapse without hunting.
 */

const BUTTON_SIZE = 48;
// P114 — was 60vh; not enough to show SessionPanel inline (host form +
// rooms list + join-by-id) plus Leaderboard plus gear. 92vh leaves
// the top hamburger button area uncovered so the user can dismiss.
const DRAWER_MAX_HEIGHT_VH = 92;

interface MobileMenuProps {
    children: ReactNode;
}

export default function MobileMenu({ children }: MobileMenuProps) {
    const [open, setOpen] = useState(false);

    return (
        <>
            <button
                data-testid="mobile-menu-toggle"
                onPointerDown={(e) => { e.preventDefault(); setOpen(v => !v); }}
                style={{
                    position: 'fixed',
                    left: 'calc(env(safe-area-inset-left, 0px) + 12px)',
                    top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
                    width: BUTTON_SIZE,
                    height: BUTTON_SIZE,
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.35)',
                    background: open ? 'rgba(40,40,55,0.95)' : 'rgba(20,20,30,0.75)',
                    color: '#fff',
                    fontSize: 22,
                    fontFamily: 'Orbitron, sans-serif',
                    fontWeight: 700,
                    cursor: 'pointer',
                    pointerEvents: 'auto',
                    touchAction: 'none',
                    zIndex: 1100,
                }}
                aria-label={open ? 'Close menu' : 'Open menu'}
            >
                {open ? '×' : '☰'}
            </button>
            <div
                data-testid="mobile-drawer"
                style={{
                    position: 'fixed',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    background: 'rgba(15,15,25,0.96)',
                    borderTop: '1px solid rgba(255,255,255,0.15)',
                    transform: open ? 'translateY(0)' : 'translateY(100%)',
                    transition: 'transform 200ms ease-out',
                    maxHeight: `${DRAWER_MAX_HEIGHT_VH}vh`,
                    overflowY: 'auto',
                    padding: 'max(env(safe-area-inset-bottom, 0px), 16px) 16px 16px',
                    pointerEvents: open ? 'auto' : 'none',
                    zIndex: 1050,
                    color: '#fff',
                }}
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {children}
                </div>
            </div>
        </>
    );
}
