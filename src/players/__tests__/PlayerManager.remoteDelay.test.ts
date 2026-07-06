import { describe, expect, it } from '@jest/globals';
import { PlayerManager } from '../PlayerManager';
import { Snapshot } from '../../net/SnapshotBuffer';

function makeSnapshot(tMs: number, x: number): Snapshot {
    return {
        tMs, x, y: 0, vx: 10, vy: 0, angle: 0, angVel: 0, drifting: false,
        name: 'R', score: { frameScore: 0, driftScore: 0, highScore: 0 },
    };
}

describe('PlayerManager remote-delay diagnostics (E52.1)', () => {
    it('records serverNow - sampledTimeMs per interpolated remote', () => {
        const pm = new PlayerManager();
        pm.onNetworkSnapshot('remote1', makeSnapshot(1000, 0), []);
        pm.onNetworkSnapshot('remote1', makeSnapshot(1050, 5), []);

        // renderTime 1025 falls between the two snapshots; serverNow 1125
        // → perceived delay = 1125 - 1025 = 100 ms.
        pm.interpolateRemotes(1025, 0, 'local-id', 1125);

        const stats = pm.getRemoteDelayStats();
        expect(stats.count).toBe(1);
        expect(stats.meanMs).toBeCloseTo(100, 0);
    });

    it('records nothing when there are no remotes', () => {
        const pm = new PlayerManager();
        pm.interpolateRemotes(1000, 0, 'local-id', 1100);
        expect(pm.getRemoteDelayStats().count).toBe(0);
    });

    it('keeps working without the serverNow argument (no recording)', () => {
        const pm = new PlayerManager();
        pm.onNetworkSnapshot('remote1', makeSnapshot(1000, 0), []);
        pm.onNetworkSnapshot('remote1', makeSnapshot(1050, 5), []);
        pm.interpolateRemotes(1025, 0, 'local-id');
        expect(pm.getRemoteDelayStats().count).toBe(0);
    });
});

describe('PlayerManager remote max-jump diagnostics (E52.4)', () => {
    it('tracks the largest per-frame positional jump of a remote', () => {
        const pm = new PlayerManager();
        pm.onNetworkSnapshot('remote1', makeSnapshot(1000, 0), []);
        pm.onNetworkSnapshot('remote1', makeSnapshot(1050, 5), []);
        pm.onNetworkSnapshot('remote1', makeSnapshot(1100, 300), []); // teleport-ish

        pm.interpolateRemotes(1025, 0, 'local-id', 1125); // ~x≈2.5
        pm.interpolateRemotes(1090, 0, 'local-id', 1190); // x far along the 5→300 segment

        expect(pm.getMaxRemoteJump()).toBeGreaterThan(100);
    });

    it('is ~continuous for smooth motion', () => {
        const pm = new PlayerManager();
        for (let i = 0; i <= 10; i++) {
            pm.onNetworkSnapshot('remote1', makeSnapshot(1000 + i * 50, i * 5), []);
        }
        for (let t = 1010; t <= 1400; t += 16) {
            pm.interpolateRemotes(t, 0, 'local-id', t + 100);
        }
        expect(pm.getMaxRemoteJump()).toBeLessThan(10);
    });

    it('resets on demand', () => {
        const pm = new PlayerManager();
        pm.onNetworkSnapshot('remote1', makeSnapshot(1000, 0), []);
        pm.onNetworkSnapshot('remote1', makeSnapshot(1050, 200), []);
        pm.interpolateRemotes(1010, 0, 'local-id');
        pm.interpolateRemotes(1049, 0, 'local-id');
        pm.resetMaxRemoteJump();
        expect(pm.getMaxRemoteJump()).toBe(0);
    });
});
