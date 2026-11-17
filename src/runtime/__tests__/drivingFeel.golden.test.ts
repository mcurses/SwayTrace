/**
 * E61.3 guard rail — driving feel is pinned.
 *
 * A scripted input sequence is driven through the real per-step code
 * (GameLoopDriver.step → Player.updateBoost → Car.update → Score) and
 * every step's pose is compared, bit for bit, with a recording made
 * before this epic touched the loop (`drivingFeel.golden.json`).
 *
 * If this test fails, the car no longer drives the way it did. Do not
 * regenerate the recording to make it pass: that needs the owner's
 * word (set UPDATE_DRIVING_GOLDEN=1 only after it).
 *
 * Not covered: wall collision (the fake track has no walls) and layer
 * transitions. Nothing in E61 touches either.
 */
import { describe, expect, it } from '@jest/globals';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Car from '../../components/Car/Car';
import CarData from '../../components/Car/CarData';
import Player from '../../components/Player/Player';
import Score from '../../components/Score/Score';
import { HSLColor } from '../../utils/HSLColor';
import { GameLoopDriver } from '../GameLoopDriver';

/** The fake below implements only what the step reads; this names the cast. */
type LoopGame = ConstructorParameters<typeof GameLoopDriver>[0];

const STEP_MS = 1000 / 120;
const GOLDEN = join(__dirname, 'drivingFeel.golden.json');

type Keys = Partial<Record<'ACCELERATE' | 'BRAKE' | 'LEFT' | 'RIGHT' | 'HANDBRAKE', boolean>>;

/** [seconds, keys held] — 12 s of driving: launch, corner, drift, brake, turn, coast. */
const SCRIPT: Array<[number, Keys]> = [
    [3.0, { ACCELERATE: true }],
    [1.5, { ACCELERATE: true, RIGHT: true }],
    [1.5, { ACCELERATE: true, LEFT: true, HANDBRAKE: true }],
    [2.0, { ACCELERATE: true }],
    [1.0, { BRAKE: true }],
    [2.0, { ACCELERATE: true, LEFT: true }],
    [1.0, {}],
];

function loadCarTypes(): void {
    const raw = JSON.parse(readFileSync(join(__dirname, '..', '..', 'assets', 'cars.json'), 'utf8'));
    CarData.types = raw.types.map((t: any) => ({
        name: t.name,
        turnRate: t.turnRate,
        grip: t.grip,
        driftThreshold: t.driftThreshold,
        mass: t.mass,
        dimensions: t.dimensions,
        engineForce: t.engineForce,
        baseColor: new HSLColor(t.baseColor.h, t.baseColor.s, t.baseColor.b, t.baseColor.a ?? 1),
    }));
}

/** The smallest game the step needs; `connected` is the only thing a test varies. */
function fakeGame(carName: string, connected: boolean) {
    const car = new Car(1000, 1000, 0, CarData.getByName(carName));
    const player = new Player('local', 'tester', car, new Score(), 'golden');
    let held: Keys = {};
    const game = {
        dayCycle: { tick: () => undefined },
        net: {
            socketId: 'local',
            connected,
            getServerTime: () => 0,
            triggerBoostFlash: () => undefined,
            queueLapFinish: () => undefined,
        },
        session: { trackName: 'golden', carType: carName, playerName: 'tester', scores: {} },
        pendingSpawn: null,
        track: { checkpoints: [], getWallHit: () => null },
        playerManager: {
            ensureLocalPlayer: () => player,
            getLocalPlayer: () => player,
            getPlayers: () => ({ local: player }),
            getLapCounter: () => null,
            updateLapTiming: () => null,
        },
        ghostController: { setTrack: () => undefined, setEnabled: () => undefined },
        scheduler: { tick: () => undefined },
        raceController: { effectivePhase: () => 'idle' },
        inputController: {
            setFrozen: () => undefined,
            setAnalog: () => undefined,
            getActions: () => ({ ...held, BOOST: false }),
            getAnalog: () => ({ aimX: 0, aimY: 0, aimMagnitude: 0 }),
            getCompatKeysFromActions: (a: Keys) => ({
                ArrowUp: !!a.ACCELERATE,
                ArrowDown: !!a.BRAKE,
                ArrowLeft: !!a.LEFT,
                ArrowRight: !!a.RIGHT,
                Space: !!a.HANDBRAKE,
            }),
        },
        state: { setScore: () => undefined },
        collectibleController: { findPickupAt: () => null },
        layerTransitions: { apply: () => null },
        zoom: { update: () => 1 },
        camera: { setScale: () => undefined, position: { x: 0, y: 0 } },
        canvasSize: { width: 800, height: 600 },
        particleSystem: null,
        worldScale: 1,
    };
    return { game, player, hold: (k: Keys) => { held = k; } };
}

function drive(carName: string, connected: boolean): { sha256: string; samples: number[][]; steps: number } {
    const { game, player, hold } = fakeGame(carName, connected);
    const driver = new GameLoopDriver(game as unknown as LoopGame);
    const all: number[] = [];
    const samples: number[][] = [];
    let steps = 0;
    for (const [seconds, keys] of SCRIPT) {
        hold(keys);
        const n = Math.round((seconds * 1000) / STEP_MS);
        for (let i = 0; i < n; i++) {
            driver.step(STEP_MS);
            steps++;
            const c = player.car;
            const row = [c.position.x, c.position.y, c.angle, c.velocity.x, c.velocity.y, player.boostCharge];
            all.push(...row);
            if (steps % 120 === 0) samples.push(row);
        }
    }
    const sha256 = createHash('sha256').update(Buffer.from(new Float64Array(all).buffer)).digest('hex');
    return { sha256, samples, steps };
}

const CARS = ['default', 'speedy', 'hoonivan'];

describe('driving feel is pinned (E61.3 guard rail)', () => {
    loadCarTypes();

    if (process.env.UPDATE_DRIVING_GOLDEN === '1' || !existsSync(GOLDEN)) {
        const out: Record<string, unknown> = {};
        for (const name of CARS) out[name] = drive(name, true);
        writeFileSync(GOLDEN, JSON.stringify(out, null, 1) + '\n');
    }
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));

    it.each(CARS)('%s drives the recorded path, bit for bit', (name) => {
        const run = drive(name, true);
        expect(run.steps).toBe(golden[name].steps);
        // Samples first: a readable diff when the path moved.
        expect(run.samples).toEqual(golden[name].samples);
        expect(run.sha256).toBe(golden[name].sha256);
    });

    it('the car actually moves in the script (the recording is not a parked car)', () => {
        const run = drive('default', true);
        const last = run.samples[run.samples.length - 1];
        expect(Math.hypot(last[0] - 1000, last[1] - 1000)).toBeGreaterThan(2000);
    });

    it('a finished lap is announced to the UI with its time and the previous best, also with no server connection (E61.4)', () => {
        // `false` = net.connected is false: laps are announced offline too.
        const { game } = fakeGame('default', false);
        const seen: Array<{ type: string; ev: unknown }> = [];
        const g = game as unknown as Record<string, unknown>;
        g.eventBus = { emit: (type: string, ev: unknown) => { seen.push({ type, ev }); } };
        let laps = 0;
        (game.playerManager as unknown as { updateLapTiming: () => unknown }).updateLapTiming = () => {
            laps++;
            if (laps === 2) return { lapCompleted: true, lastLapMs: 61234, prevBestLapMs: null };
            if (laps === 4) return { lapCompleted: true, lastLapMs: 60000, prevBestLapMs: 61234 };
            return { lapCompleted: false, lastLapMs: null, prevBestLapMs: null };
        };
        const driver = new GameLoopDriver(game as unknown as LoopGame);
        for (let i = 0; i < 5; i++) driver.step(STEP_MS);
        expect(seen.filter((s) => s.type === 'lap:finished').map((s) => s.ev)).toEqual([
            { lapMs: 61234, prevBestMs: null },
            { lapMs: 60000, prevBestMs: 61234 },
        ]);
    });

    it.each(CARS)('%s drives the same path with no server connection', (name) => {
        const offline = drive(name, false);
        expect(offline.samples).toEqual(golden[name].samples);
        expect(offline.sha256).toBe(golden[name].sha256);
    });
});
