/**
 * E61.3 — what the connection indicator shows, as a pure state step.
 *
 * `null` means connected (or still on the very first attempt): show
 * nothing. Otherwise the game is offline and retrying; solo driving
 * keeps working, which the text says.
 */
export interface OfflineState {
    /** Retry number of the attempt in progress; 0 right after the drop. */
    attempt: number;
}

export type ConnectionEvent =
    | { kind: 'connected' }
    | { kind: 'disconnected' }
    | { kind: 'reconnecting'; attempt: number };

export function nextConnectionState(state: OfflineState | null, ev: ConnectionEvent): OfflineState | null {
    switch (ev.kind) {
        case 'connected':
            return null;
        case 'disconnected':
            return state ?? { attempt: 0 };
        case 'reconnecting':
            return { attempt: ev.attempt };
    }
}

export function offlineText(state: OfflineState): string {
    const retry = state.attempt > 1 ? ` (try ${state.attempt})` : '';
    return `Offline: you can keep driving solo. Reconnecting…${retry}`;
}
