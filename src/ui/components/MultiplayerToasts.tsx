import React, { useEffect, useState } from 'react';
import { GameEventBus } from '../../runtime/events/GameEvents';

interface Toast {
    id: string;
    text: string;
    expiresAt: number;
}

const TOAST_TTL_MS = 4000;

function fmtLap(ms: number): string {
    const totalSec = ms / 1000;
    const min = Math.floor(totalSec / 60);
    const sec = (totalSec - min * 60).toFixed(2);
    return min > 0 ? `${min}:${sec.padStart(5, '0')}` : `${sec}s`;
}

export default function MultiplayerToasts({ events }: { events: GameEventBus | undefined }) {
    const [toasts, setToasts] = useState<Toast[]>([]);

    useEffect(() => {
        if (!events) return;
        const off = events.on('mp:remoteLapFinish', (ev) => {
            const name = ev.playerName || 'player';
            const lapStr = fmtLap(ev.lapMs);
            const text = `${name} — lap ${ev.lapNumber}: ${lapStr}`;
            setToasts((cur) => [
                ...cur,
                { id: `${ev.playerId}-${ev.lapNumber}-${ev.finishServerMs}`, text, expiresAt: Date.now() + TOAST_TTL_MS },
            ]);
        });
        return () => { off(); };
    }, [events]);

    useEffect(() => {
        if (toasts.length === 0) return;
        const iv = setInterval(() => {
            const now = Date.now();
            setToasts((cur) => cur.filter((t) => t.expiresAt > now));
        }, 200);
        return () => clearInterval(iv);
    }, [toasts.length]);

    if (toasts.length === 0) return null;

    return (
        <div
            data-testid="mp-toasts"
            style={{
                position: 'absolute',
                top: 16,
                left: '50%',
                transform: 'translateX(-50%)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                pointerEvents: 'none',
                zIndex: 1000,
            }}
        >
            {toasts.map((t) => (
                <div
                    key={t.id}
                    style={{
                        background: 'rgba(0, 0, 0, 0.65)',
                        color: '#e0ffe0',
                        padding: '6px 12px',
                        borderRadius: 6,
                        font: '13px monospace',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                        whiteSpace: 'nowrap',
                    }}
                >
                    {t.text}
                </div>
            ))}
        </div>
    );
}
