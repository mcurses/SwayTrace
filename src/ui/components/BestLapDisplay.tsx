import React from 'react';

interface BestLapDisplayProps {
    bestLapMs: number | null;
    /** E23.4 — live gap to ghost. Positive = behind, negative = ahead. */
    ghostDeltaMs?: number | null;
}

function formatLapTime(ms: number): string {
    const totalSeconds = ms / 1000;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.floor(totalSeconds % 60);
    const milliseconds = Math.floor(ms % 1000);
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
}

function formatDelta(ms: number): string {
    const sign = ms >= 0 ? '+' : '-';
    const absMs = Math.abs(ms);
    const totalSeconds = absMs / 1000;
    const seconds = Math.floor(totalSeconds);
    const millis = Math.floor(absMs % 1000);
    return `${sign}${seconds}.${millis.toString().padStart(3, '0')}`;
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
    const delta = props.ghostDeltaMs;
    // E23.4 — green = ahead of ghost, red = behind. Same dim aesthetic
    // as the lap time itself.
    const deltaColor = delta == null
        ? null
        : delta < 0
            ? 'rgba(120, 220, 140, 0.6)'
            : 'rgba(230, 130, 130, 0.6)';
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
            textAlign: 'center',
        }}>
            <div>{formatLapTime(props.bestLapMs)}</div>
            {delta != null && deltaColor && (
                <div style={{
                    marginTop: '8px',
                    fontSize: '28px',
                    color: deltaColor,
                }}>
                    {formatDelta(delta)}
                </div>
            )}
        </div>
    );
}
