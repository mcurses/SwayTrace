import React from 'react';

interface BestLapDisplayProps {
    bestLapMs: number | null;
}

function formatLapTime(ms: number): string {
    const totalSeconds = ms / 1000;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    const milliseconds = Math.floor(ms % 1000);
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
}

/**
 * P076 — large persistent best-lap time at the bottom centre of the
 * viewport. Digit height (~45 px at the chosen 64 px font-size) is
 * comfortably above the car silhouette (~30 world units long), so the
 * number reads as a primary HUD element rather than competing with
 * driving info.
 *
 * Orbitron is loaded from Google Fonts in index.html; the stack falls
 * back to a monospace family if the network is unavailable. Tabular
 * numerals keep the digits aligned as the milliseconds tick.
 */
export default function BestLapDisplay(props: BestLapDisplayProps) {
    if (props.bestLapMs === null) return null;
    return (
        <div style={{
            position: 'absolute',
            bottom: '32px',
            left: '50%',
            transform: 'translateX(-50%)',
            pointerEvents: 'none',
            // P077 — was bright white with heavy drop-shadow (read as a
            // toxic primary HUD element). Dim grey + low alpha + no
            // shadow → ambient info, doesn't compete with driving.
            color: 'rgba(200, 200, 200, 0.38)',
            fontFamily: "'Orbitron', 'SF Mono', 'Menlo', 'Consolas', monospace",
            fontWeight: 500,
            fontSize: '64px',
            lineHeight: 1,
            letterSpacing: '0.04em',
            fontVariantNumeric: 'tabular-nums',
            userSelect: 'none',
        }}>
            {formatLapTime(props.bestLapMs)}
        </div>
    );
}
