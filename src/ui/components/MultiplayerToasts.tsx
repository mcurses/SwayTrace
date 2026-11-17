import React, { useEffect, useState } from 'react';
import { tokens } from '../theme';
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
        const offLap = events.on('mp:remoteLapFinish', (ev) => {
            const name = ev.playerName || 'player';
            const lapStr = fmtLap(ev.lapMs);
            const text = `${name} — lap ${ev.lapNumber}: ${lapStr}`;
            setToasts((cur) => [
                ...cur,
                { id: `${ev.playerId}-${ev.lapNumber}-${ev.finishServerMs}`, text, expiresAt: Date.now() + TOAST_TTL_MS },
            ]);
        });
        // E52.3 — room membership notices pushed over the ws channel.
        const offNotice = events.on('mp:roomNotice', (ev) => {
            setToasts((cur) => [
                ...cur,
                { id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: ev.text, expiresAt: Date.now() + TOAST_TTL_MS },
            ]);
        });
        return () => { offLap(); offNotice(); };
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
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
            }}
        >
            {toasts.map((t) => (
                <div
                    key={t.id}
                    style={{
                        background: tokens.cardBg,
                        border: tokens.border,
                        color: tokens.text,
                        padding: '6px 12px',
                        borderRadius: tokens.radius,
                        font: '13px monospace',
                        boxShadow: tokens.shadow,
                        whiteSpace: 'nowrap',
                    }}
                >
                    {t.text}
                </div>
            ))}
        </div>
    );
}
