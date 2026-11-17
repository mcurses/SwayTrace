import React, { useCallback, useEffect, useState } from 'react';
import { GameEventBus } from '../../runtime/events/GameEvents';
import {
    browserStorage,
    controlsCardVisible,
    ControlsDevice,
    controlRows,
    isDriveKey,
    markControlsSeen,
    shouldShowControlsCard,
} from '../controlsCard';
import { uiModeOf } from '../uiMode';
import { DISPLAY_FONT, tokens } from '../theme';

/**
 * E61.2 — the first thing a new visitor sees: how to drive, and where
 * the menu is. Shown once per browser; goes away on the first drive
 * input or on "Got it"; the menu's Controls button brings it back.
 *
 * It never blocks driving: only the card itself takes pointer input.
 */
interface ControlsCardProps {
    events: GameEventBus | undefined;
    device: ControlsDevice;
    /** Injected in tests; defaults to the browser's localStorage. */
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const keyCap: React.CSSProperties = {
    display: 'inline-block',
    minWidth: 26,
    padding: '2px 7px',
    marginRight: 4,
    borderRadius: 5,
    border: '1px solid rgba(255,255,255,0.45)',
    background: 'rgba(255,255,255,0.10)',
    textAlign: 'center',
    font: '600 13px ui-monospace, monospace',
};

export default function ControlsCard({ events, device, storage }: ControlsCardProps) {
    const store = storage === undefined ? browserStorage() : storage;
    const [open, setOpen] = useState(() => shouldShowControlsCard(store));
    const [inPlay, setInPlay] = useState(true);
    const [menuOpen, setMenuOpen] = useState(false);

    const dismiss = useCallback(() => {
        markControlsSeen(store);
        setOpen(false);
    }, [store]);

    useEffect(() => {
        if (!events) return;
        const offs = [
            events.on('ui:showControls', () => setOpen(true)),
            events.on('mode:changed', (ev) => setInPlay(uiModeOf(ev.mode) === 'play')),
            events.on('ui:menuOpenChanged', (ev) => setMenuOpen(ev.open)),
        ];
        return () => { offs.forEach((off) => off()); };
    }, [events]);

    // First drive input means the visitor has it: get out of the way.
    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => { if (isDriveKey(e.code)) dismiss(); };
        const onPointer = (e: PointerEvent) => {
            const target = e.target as Element | null;
            if (target?.closest?.('[data-testid="touch-controls"]')) dismiss();
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('pointerdown', onPointer, true);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('pointerdown', onPointer, true);
        };
    }, [open, dismiss]);

    if (!controlsCardVisible({ open, inPlay, menuOpen })) return null;

    const rows = controlRows(device);
    return (
        <div
            data-testid="controls-card"
            role="dialog"
            aria-label="How to drive"
            style={{
                position: 'fixed',
                left: '50%',
                // Keyboard: low on the screen so the car in the middle stays
                // visible. Touch: at the top, clear of both thumbs.
                ...(device === 'touch'
                    ? { top: 'calc(env(safe-area-inset-top, 0px) + 12px)' }
                    : { bottom: 28 }),
                transform: 'translateX(-50%)',
                zIndex: 150, // below Mantine modals (200): the menu opens over the card
                width: 'min(92vw, 380px)',
                padding: '16px 18px',
                borderRadius: tokens.radius,
                background: tokens.cardBg,
                border: tokens.border,
                boxShadow: tokens.shadow,
                color: tokens.text,
                font: '14px system-ui, sans-serif',
                pointerEvents: 'auto',
            }}
        >
            <div style={{ fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: 16, marginBottom: 10 }}>
                How to drive
            </div>
            <div style={{ display: 'grid', rowGap: 8 }}>
                {rows.map((row) => (
                    <div key={row.action} data-control={row.action} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {row.keys.length > 0 && (
                            <span style={{ flex: '0 0 auto', minWidth: 78 }}>
                                {row.keys.map((k) => <kbd key={k} style={keyCap}>{k}</kbd>)}
                            </span>
                        )}
                        <span style={{ opacity: 0.9 }}>{row.label}</span>
                    </div>
                ))}
            </div>
            <div style={{ marginTop: 12, fontSize: 12, opacity: 0.7 }}>
                {device === 'touch'
                    ? 'The ☰ button top left opens the menu: tracks, cars, racing with friends.'
                    : 'Esc or the Menu button top left opens the menu: tracks, cars, racing with friends.'}
            </div>
            <button
                type="button"
                className={tokens.focusClass}
                data-testid="controls-card-dismiss"
                onClick={dismiss}
                style={{
                    marginTop: 12,
                    width: '100%',
                    padding: '8px 12px',
                    borderRadius: tokens.radius,
                    border: 'none',
                    background: tokens.accent,
                    color: '#fff',
                    font: '600 14px system-ui, sans-serif',
                    cursor: 'pointer',
                }}
            >
                Got it
            </button>
        </div>
    );
}
