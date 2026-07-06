/**
 * E53.2 — client-side race state. Consumes race-event pushes from the
 * server (via NetworkController) and exposes an EFFECTIVE phase derived
 * from the synced server clock, so the GO moment doesn't wait for the
 * server's next tick push: during countdown, once serverNow crosses the
 * deadline the effective phase is already 'racing' (±ServerTimeSync
 * accuracy, well inside the ±150 ms budget).
 *
 * Temp sessions have no race — everything here is inert until a
 * race-event for the CURRENT room arrives.
 */

import type { RaceSnapshot, RacePhase } from '../server/raceMachine';
import type { RaceEventMessage } from '../net/RoomEventMessage';

export interface RaceControllerEvents {
    /** Fires on every accepted snapshot (standings updates included). */
    onSnapshot?: (race: RaceSnapshot) => void;
    /** Fires when the SERVER phase changes between snapshots. */
    onPhaseChange?: (phase: RacePhase, race: RaceSnapshot) => void;
}

export class RaceController {
    private snap: RaceSnapshot | null = null;
    private snapRoomId: string | null = null;

    constructor(private events: RaceControllerEvents = {}) {}

    get race(): RaceSnapshot | null {
        return this.snap;
    }

    /** Apply a pushed race event. Ignores events for other rooms. */
    applyPushedRace(evt: RaceEventMessage, currentRoomId: string): void {
        if (evt.roomId !== currentRoomId) return;
        const prevPhase = this.snap?.phase ?? 'lobby';
        this.snap = evt.race;
        this.snapRoomId = evt.roomId;
        this.events.onSnapshot?.(evt.race);
        if (evt.race.phase !== prevPhase) {
            this.events.onPhaseChange?.(evt.race.phase, evt.race);
        }
    }

    /** Reset on room leave / room change. */
    clear(): void {
        this.snap = null;
        this.snapRoomId = null;
    }

    /**
     * Phase as of the synced server clock — flips countdown→racing and
     * racing→results locally at the deadline instead of waiting for the
     * server tick push.
     */
    effectivePhase(serverNowMs: number): RacePhase {
        if (!this.snap) return 'lobby';
        const { phase, phaseEndsAtMs } = this.snap;
        if (phaseEndsAtMs === null) return phase;
        if (serverNowMs < phaseEndsAtMs) return phase;
        if (phase === 'countdown') return 'racing';
        if (phase === 'racing') return 'results';
        return phase;
    }

    /** ms until the current phase deadline (0 when past / none). */
    msUntilPhaseEnd(serverNowMs: number): number {
        const end = this.snap?.phaseEndsAtMs ?? null;
        if (end === null) return 0;
        return Math.max(0, end - serverNowMs);
    }

    /** The room this snapshot belongs to (probe/diag). */
    get roomId(): string | null {
        return this.snapRoomId;
    }
}
