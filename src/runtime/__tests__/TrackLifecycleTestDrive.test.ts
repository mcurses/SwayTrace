/**
 * E63.6 — the play side of Test and Exit: a test drive never writes the
 * stored tracks and never reaches a multiplayer room; leaving the editor
 * drops the test copy again.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TrackLifecycle } from '../TrackLifecycle';
import { TestDriveCopy } from '../../editor/testDriveCopy';
import { Serializer } from '../../editor/Serializer';
import TrackData from '../../components/Playfield/TrackData';
import type { TrackBundle } from '../../editor/EditorState';

class FakeStorage {
    data = new Map<string, string>();
    get length(): number { return this.data.size; }
    key(i: number): string | null { return [...this.data.keys()][i] ?? null; }
    getItem(k: string): string | null { return this.data.has(k) ? this.data.get(k)! : null; }
    setItem(k: string, v: string): void { this.data.set(k, v); }
    removeItem(k: string): void { this.data.delete(k); }
    snapshot(): Map<string, string> { return new Map(this.data); }
}

function road(id: string, name: string): TrackBundle {
    const b = { ...Serializer.createEmptyBundle(), id, name };
    b.centerPath = [
        { id: 'a', x: 300, y: 300 }, { id: 'b', x: 900, y: 300 }, { id: 'c', x: 600, y: 900 },
    ] as TrackBundle['centerPath'];
    b.derived = { bounds: [[[0, 0], [10, 0], [10, 10]]], checkpoints: [], timestamp: b.updatedAt + 1 };
    b.finishLine = { a: { x: 10, y: 0 }, b: { x: 10, y: 20 } };
    return b;
}

function fakeGame(trackName: string) {
    const car = { position: { x: 0, y: 0 }, angle: 0 };
    const notices: string[] = [];
    const g = {
        mapSize: { width: 6, height: 6 },
        session: { trackName },
        state: { updateTrack: jest.fn((id: string) => { g.session.trackName = id; }) },
        playerManager: { getLocalPlayer: () => ({ car }), resetLapCounter: jest.fn() },
        roomController: { isHost: true, currentRoomId: 'room1', setTrack: jest.fn() },
        sessionClient: { getSessionId: () => 'me' },
        eventBus: { emit: (_: string, p: { text: string }) => notices.push(p.text) },
    };
    return { g, car, notices };
}

let storage: FakeStorage;
const glob = globalThis as unknown as { localStorage?: unknown };

beforeEach(() => {
    storage = new FakeStorage();
    glob.localStorage = storage;
    TestDriveCopy.clear();
    TrackData.tracks = [];
});

afterEach(() => {
    TestDriveCopy.clear();
    delete glob.localStorage;
    jest.restoreAllMocks();
});

describe('TrackLifecycle test drive (E63.6)', () => {
    it('drives the unsaved copy without writing storage', () => {
        Serializer.saveToLocalStorage(road('custom_a', 'Stored'));
        const before = storage.snapshot();
        const { g, car } = fakeGame('bounds2');
        const life = new TrackLifecycle(g as never);
        const load = jest.spyOn(life, 'loadTrack').mockImplementation(() => undefined);
        jest.spyOn(life, 'applyMapSize').mockImplementation(() => undefined);

        life.startTestDrive({ bundle: road('custom_a', 'Edited'), scaledMapSize: { width: 6, height: 6 }, finishSpawn: { x: 7, y: 8, angle: 1 } });

        expect(storage.snapshot()).toEqual(before);
        expect(TestDriveCopy.forId('custom_a')?.name).toBe('Edited');
        expect(TrackData.tracks.map((t) => t.name)).toEqual(['custom_a']);
        expect(g.state.updateTrack).toHaveBeenCalledWith('custom_a');
        expect(load).toHaveBeenCalledWith('custom_a', { skipStateUpdate: true });
        expect(car).toEqual({ position: { x: 7, y: 8 }, angle: 1 });
    });

    it('a room never follows a test drive, and the unsaved copy is never published', async () => {
        const { g, notices } = fakeGame('custom_a');
        const life = new TrackLifecycle(g as never);
        expect(life.roomShouldFollow('custom_a')).toBe(true);
        TestDriveCopy.set(road('custom_a', 'Edited'));
        expect(life.roomShouldFollow('custom_a')).toBe(false);
        expect(life.localTrackToPublish()).toBeNull();
        expect(await life.publishCurrentTrackIfLocal({ confirmed: true })).toBe('custom_a');
        expect(storage.data.size).toBe(0);
        expect(notices.join(' ')).toMatch(/not saved/);
    });

    it('leaving after a test drops the copy, writes nothing, and loads the chosen track', () => {
        Serializer.saveToLocalStorage(road('custom_a', 'Stored'));
        const before = storage.snapshot();
        TestDriveCopy.set(road('custom_a', 'Edited'));
        const { g, car } = fakeGame('custom_a');
        const life = new TrackLifecycle(g as never);
        const load = jest.spyOn(life, 'loadTrack').mockImplementation(() => undefined);

        life.leaveEditor({ trackId: 'custom_a', reload: true, endTestDrive: true });

        expect(TestDriveCopy.get()).toBeNull();
        expect(storage.snapshot()).toEqual(before);
        expect(load).toHaveBeenCalledWith('custom_a');
        // Placed on the stored track's start line, like the old Play did.
        expect(car.position.x).toBeCloseTo(60);
        expect(g.playerManager.resetLapCounter).toHaveBeenCalled();
    });

    it('leaving without reload loads nothing', () => {
        const { g } = fakeGame('bounds2');
        const life = new TrackLifecycle(g as never);
        const load = jest.spyOn(life, 'loadTrack').mockImplementation(() => undefined);
        life.leaveEditor({ trackId: 'bounds2', reload: false, endTestDrive: false });
        expect(load).not.toHaveBeenCalled();
    });
});
