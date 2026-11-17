import React, { useEffect, useState } from 'react';
import { tokens } from '../theme';
import { GameEventBus } from '../../runtime/events/GameEvents';
import { nextConnectionState, OfflineState, offlineText } from '../connectionBanner';

/**
 * E52.2 / E61.3 — always-on indicator while there is no server
 * connection. Hidden when connected. The game keeps running offline
 * (solo laps against your ghost), so the text says that instead of
 * only "reconnecting".
 */
export default function ConnectionStatus({ events, initial = null }: {
    events: GameEventBus | undefined;
    /** Test hook: start in a given state. */
    initial?: OfflineState | null;
}) {
    const [state, setState] = useState<OfflineState | null>(initial);

    useEffect(() => {
        if (!events) return;
        const offs = [
            events.on('network:reconnecting', (ev) => setState((s) => nextConnectionState(s, { kind: 'reconnecting', attempt: ev.attempt }))),
            events.on('network:disconnected', () => setState((s) => nextConnectionState(s, { kind: 'disconnected' }))),
            events.on('network:reconnected', () => setState((s) => nextConnectionState(s, { kind: 'connected' }))),
            events.on('network:connected', () => setState((s) => nextConnectionState(s, { kind: 'connected' }))),
        ];
        return () => { offs.forEach((off) => off()); };
    }, [events]);

    if (state === null) return null;

    return (
        <div
            data-testid="connection-status"
            role="status"
            style={{
                background: tokens.alertBg,
                color: '#fff',
                borderRadius: tokens.radius,
                padding: '4px 10px',
                font: '12px monospace',
                pointerEvents: 'none',
            }}
        >
            {offlineText(state)}
        </div>
    );
}
