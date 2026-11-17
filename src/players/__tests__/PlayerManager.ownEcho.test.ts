import { describe, expect, it } from '@jest/globals';
import { PlayerManager } from '../PlayerManager';
import { Snapshot } from '../../net/SnapshotBuffer';
import Session from '../../components/Session/Session';

function makeSnapshot(tMs: number, x: number): Snapshot {
    return {
        tMs, x, y: 0, vx: 10, vy: 0, angle: 0, angVel: 0, drifting: false,
        name: 'R', score: { frameScore: 0, driftScore: 0, highScore: 0 },
    };
}

const meta = (trackId: string) => ({ trackId, carType: '', boosting: false, boostMsRemaining: 0 });

function managerOnTrack(trackName: string): PlayerManager {
    const pm = new PlayerManager();
    // Not `new Session()`: its constructor reads the car list, which is empty under jest.
    const session: Session = Object.assign(Object.create(Session.prototype) as Session, { playerName: 'Me', carType: '' });
    pm.ensureLocalPlayer(session, 'me', '', trackName);
    return pm;
}

describe('PlayerManager: the echo of the local player\'s own message (P143)', () => {
    it('keeps the local player in the player list when its own echo still names the previous track', () => {
        const pm = managerOnTrack('new-track');
        const local = pm.getLocalPlayer();

        pm.onNetworkSnapshot('me', makeSnapshot(1000, 0), [], meta('old-track'));

        expect(pm.getPlayers()['me']).toBe(local);
    });

    it('does not hand the stale echo\'s skid marks to the local player', () => {
        const pm = managerOnTrack('new-track');
        const stamp = { x: 1, y: 2, angle: 0, weight: 40, h: 0, s: 1, b: 1, overscore: false, tMs: 1000, layer: 0 };

        pm.onNetworkSnapshot('me', makeSnapshot(1000, 0), [stamp], meta('old-track'));

        expect(pm.getLocalPlayer()?.pendingTrailStamps).toHaveLength(0);
    });

    it('still removes another player who is on a different track', () => {
        const pm = managerOnTrack('new-track');
        pm.onNetworkSnapshot('other', makeSnapshot(1000, 0), [], meta('new-track'));
        expect(pm.getPlayers()['other']).toBeDefined();

        pm.onNetworkSnapshot('other', makeSnapshot(1050, 5), [], meta('old-track'));

        expect(pm.getPlayers()['other']).toBeUndefined();
    });
});
