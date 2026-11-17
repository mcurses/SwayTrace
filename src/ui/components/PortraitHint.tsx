import React, { useEffect, useState } from 'react';
import { DISPLAY_FONT } from '../fonts';

/**
 * E42.6 — overlays a "rotate to landscape" hint whenever a touch
 * device is in portrait orientation. Dismissible via a "play anyway"
 * button for tablets / desktops where orientation reporting lies.
 */

interface PortraitHintProps {
    enabled: boolean;
}

function isPortrait(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
        return window.matchMedia('(orientation: portrait)').matches;
    } catch {
        return false;
    }
}

export default function PortraitHint({ enabled }: PortraitHintProps) {
    const [portrait, setPortrait] = useState<boolean>(isPortrait());
    const [dismissed, setDismissed] = useState(false);

    useEffect(() => {
        if (!enabled) return;
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia('(orientation: portrait)');
        const handler = () => setPortrait(mq.matches);
        try {
            mq.addEventListener('change', handler);
            return () => mq.removeEventListener('change', handler);
        } catch {
            // Older Safari
            mq.addListener?.(handler);
            return () => mq.removeListener?.(handler);
        }
    }, [enabled]);

    if (!enabled || !portrait || dismissed) return null;

    return (
        <div
            data-testid="portrait-hint"
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.92)',
                color: '#fff',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 20,
                zIndex: 2000,
                pointerEvents: 'auto',
                padding: 24,
                textAlign: 'center',
                fontFamily: DISPLAY_FONT,
            }}
        >
            <div style={{ fontSize: 48, lineHeight: 1 }}>↻</div>
            <div style={{ fontSize: 22, fontWeight: 600 }}>Rotate your device</div>
            <div style={{ fontSize: 14, opacity: 0.7, maxWidth: 320 }}>
                SwayTrace plays best in landscape. Turn your phone
                sideways to drive.
            </div>
            <button
                onPointerDown={(e) => { e.preventDefault(); setDismissed(true); }}
                style={{
                    marginTop: 12,
                    padding: '12px 24px',
                    minHeight: 48,
                    border: '1px solid rgba(255,255,255,0.5)',
                    borderRadius: 8,
                    background: 'transparent',
                    color: '#fff',
                    fontFamily: 'inherit',
                    fontSize: 14,
                    cursor: 'pointer',
                    touchAction: 'manipulation',
                }}
            >
                play anyway
            </button>
        </div>
    );
}
