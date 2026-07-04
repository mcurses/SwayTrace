import React, { useEffect, useState } from 'react';
import { GameEventBus } from '../../runtime/events/GameEvents';

/**
 * E52.2 — small always-on indicator while the transport is retrying.
 * Hidden when connected; shows "reconnecting…" (with attempt count
 * past the first try) until `network:reconnected` fires.
 */
export default function ConnectionStatus({ events }: { events: GameEventBus | undefined }) {
    const [attempt, setAttempt] = useState<number | null>(null);

    useEffect(() => {
        if (!events) return;
        const offs = [
            events.on('network:reconnecting', (ev) => setAttempt(ev.attempt)),
            events.on('network:reconnected', () => setAttempt(null)),
        ];
        return () => { offs.forEach((off) => off()); };
    }, [events]);

    if (attempt === null) return null;

    return (
        <div
            data-testid="connection-status"
            style={{
                background: 'rgba(160, 40, 40, 0.85)',
                color: '#fff',
                borderRadius: 6,
                padding: '4px 10px',
                font: '12px monospace',
                pointerEvents: 'none',
            }}
        >
            ⟳ reconnecting{attempt > 1 ? ` (try ${attempt})` : '…'}
        </div>
    );
}
