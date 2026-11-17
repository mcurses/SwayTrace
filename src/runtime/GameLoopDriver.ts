/**
 * E36.6 — per-frame physics step + render — extracted verbatim from
 * Game.ts as a buddy class. The methods are deeply coupled to Game
 * state (every subsystem), so this is a pure code move: behaviour is
 * unchanged. `this.field` becomes `this.g.field`.
 */
import type Game from '../Game';
import CarData from '../components/Car/CarData';
import { GhostController } from '../race/GhostController';
import { GHOST_DEFAULT_ON } from '../race/ghostConfig';
import { COLLECTIBLES_ENABLED } from '../collectibles/config';
import { applyBoostImpulse } from '../collectibles/boost';
import { liveDebug } from '../debug/LiveDebugStream';
import { applySpawnTo } from './SessionPoseManager';
import { computeAbsoluteSteering } from './touch/absoluteSteering';

// Buddy-class back-ref; Game's privates would require widening or
// duplicating ~50 interface fields. Pure code move (E36.6), so we cast
// through `any` once and keep behaviour identical.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type G = any;

export class GameLoopDriver {
    private lastRenderT = 0;

    constructor(private game: Game) {}

    private get g(): G {
        return this.game as unknown as G;
    }

    step(stepMs: number): void {
        const g = this.g;
        g._lastStepMs = stepMs;

        // E21 / E36.1 — day cycle tick (no-op when an override is set).
        g.dayCycle.tick(stepMs);

        if (!g.net.socketId) return;

        const socketId = g.net.socketId;
        const localPlayer = g.playerManager.ensureLocalPlayer(
            g.session,
            socketId,
            CarData.types[0]?.name || 'default',
            g.session.trackName,
        );

        if (localPlayer && g.pendingSpawn) {
            applySpawnTo(localPlayer, g.pendingSpawn);
            g.pendingSpawn = null;
        }

        if (localPlayer && !g.playerManager.getLapCounter() && g.track.checkpoints.length > 0) {
            g.playerManager.onTrackChanged(g.track, {
                minLapMs: 10000,
                requireAllCheckpoints: true,
                trackName: g.session.trackName,
            });
            g.playerManager.setCarType(g.session.carType);
            g.playerManager.setPlayerName(g.session.playerName);
            g.playerManager.setTrackScore(g.session.scores[g.session.trackName]);
        }

        // E23.2 — spin up the ghost controller once the player id is known.
        if (localPlayer && !g.ghostController) {
            g.ghostController = new GhostController(
                { playerManager: g.playerManager },
                g.session.trackName,
                localPlayer.id,
            );
            g.ghostController.setEnabled(GHOST_DEFAULT_ON);
        }
        if (g.ghostController) {
            g.ghostController.setTrack(g.session.trackName);
        }

        // E61.3 — the simulation does not wait for the server: solo driving,
        // lap timing and the ghost work offline, and a reconnect does not
        // freeze the car. Everything that talks to the server below is
        // gated on `g.net.connected` on its own.
        if (!localPlayer) return;

        g.scheduler.tick(stepMs);

        // E53.2 — freeze driving input during the race countdown. Derived
        // from the synced server clock so GO fires at the deadline, not
        // at the server's next push (±ServerTimeSync accuracy).
        g.inputController.setFrozen(
            g.raceController.effectivePhase(g.net.getServerTime()) === 'countdown',
        );

        const actions = g.inputController.getActions();
        // P118 — when the touch joystick is pushed (aimMagnitude > 0),
        // translate its screen-space aim vector into a steer + throttle
        // RELATIVE to the local car's current heading. The car turns
        // toward the joystick direction (respecting its turn rate) and
        // accelerates with the push strength. Falls through to the
        // raw analog/keyboard path when the joystick is centered.
        const analog = g.inputController.getAnalog();
        if (analog.aimMagnitude > 0 && localPlayer.car) {
            const steered = computeAbsoluteSteering({
                aimX: analog.aimX,
                aimY: analog.aimY,
                aimMagnitude: analog.aimMagnitude,
                carAngle: localPlayer.car.angle,
            });
            g.inputController.setAnalog({
                steer: steered.steer,
                throttle: steered.throttle,
            });
        }
        const compatKeys = g.inputController.getCompatKeysFromActions(actions);

        if (compatKeys['ArrowUp'] && compatKeys['ArrowDown'] && compatKeys['ArrowLeft'] && compatKeys['ArrowRight']) {
            localPlayer.score.driftScore = 30000;
        }

        const prevPosForLap = { x: localPlayer.car.position.x, y: localPlayer.car.position.y };

        localPlayer.updateBoost(stepMs, actions.BOOST);
        localPlayer.car.update(compatKeys, stepMs);
        localPlayer.car.interpolatePosition();
        localPlayer.score.update(localPlayer.car.velocity, localPlayer.car.angle);
        g.state.setScore(g.session.trackName, localPlayer.score);

        const curPosForLap = { x: localPlayer.car.position.x, y: localPlayer.car.position.y };
        const lapRes = g.playerManager.updateLapTiming(prevPosForLap, curPosForLap, Date.now(), g.session.trackName);

        // E21.3 + E21.5 — collectible pickup detection.
        const hit = COLLECTIBLES_ENABLED
            ? g.collectibleController.findPickupAt(curPosForLap.x, curPosForLap.y, 125)
            : null;
        if (hit) {
            const stepSec = Math.max(0.001, stepMs / 1000);
            const carVx = (localPlayer.car.position.x - localPlayer.car.prevPos.x) / stepSec;
            const carVy = (localPlayer.car.position.y - localPlayer.car.prevPos.y) / stepSec;
            g.particleSystem.spawnPickupBurst(hit.x, hit.y, carVx, carVy);
            localPlayer.car.velocity = applyBoostImpulse(localPlayer.car.velocity, localPlayer.car.angle);
            if (g.net.connected) g.net.triggerBoostFlash(800);
            g.collectibleController.pickup(hit.id, !g.net.connected);
            if (g.net.connected) {
                g.net.queueCollectiblePickup(hit.id, hit.x, hit.y, carVx, carVy);
            }
        }

        // E61.4 — tell the UI about every finished lap (time, previous best).
        if (lapRes?.lapCompleted && lapRes.lastLapMs != null) {
            g.eventBus?.emit('lap:finished', { lapMs: lapRes.lastLapMs, prevBestMs: lapRes.prevBestLapMs ?? null });
        }

        // Lap completion popup
        if (lapRes?.lapCompleted && lapRes.lastLapMs != null && lapRes.prevBestLapMs != null) {
            const deltaMs = lapRes.lastLapMs - lapRes.prevBestLapMs;
            const deltaSeconds = Math.abs(deltaMs) / 1000;
            const sign = deltaMs < 0 ? '-' : '+';
            const text = `${sign}${deltaSeconds.toFixed(3)}s`;
            const color = deltaMs < 0 ? 'hsla(130, 80%, 60%, 1)' : 'hsla(0, 80%, 60%, 1)';

            g.worldRenderer?.addTimeDeltaPopup({
                playerId: localPlayer.id,
                offsetY: -30,
                text,
                color,
            });
        }

        // E29.3 — broadcast lap-finish so other clients can show a toast.
        if (lapRes?.lapCompleted && lapRes.lastLapMs != null && g.net.connected) {
            g.localLapNumber = (g.localLapNumber ?? 0) + 1;
            g.net.queueLapFinish({
                playerId: localPlayer.id,
                playerName: localPlayer.name,
                trackId: g.session.trackName,
                lapMs: lapRes.lastLapMs,
                lapNumber: g.localLapNumber,
            });
        }

        localPlayer.lastPos = curPosForLap;

        const now = performance.now();
        if (localPlayer.car.isDrifting) {
            localPlayer.lastDriftTime = now;
        } else {
            localPlayer.score.curveScore = 0;
            if (now - localPlayer.lastDriftTime > 4000 && localPlayer.score.driftScore > 0) {
                localPlayer.score.endDrift();
            }
        }

        // E07.3 — evaluate layer-transition zones BEFORE collision.
        const layerBeforeApply = localPlayer.car.layer;
        const fired = g.layerTransitions.apply(localPlayer.car);
        if (fired?.kind === 'ramp' && (fired.launchZVelocity ?? 0) > 0) {
            localPlayer.car.vz = fired.launchZVelocity!;
        }
        if (liveDebug.enabled() && localPlayer.car.layer !== layerBeforeApply) {
            liveDebug.emit({
                t: performance.now(),
                kind: 'layerChange',
                from: layerBeforeApply,
                to: localPlayer.car.layer,
                pos: { x: +localPlayer.car.position.x.toFixed(1), y: +localPlayer.car.position.y.toFixed(1) },
                vel: { x: +localPlayer.car.velocity.x.toFixed(2), y: +localPlayer.car.velocity.y.toFixed(2) },
                transitionId: fired?.id ?? null,
                transitionKind: fired?.kind ?? null,
            });
        }
        // E14.2 — geometric layer snap retired in favour of P012 polygons.

        // E07.4 — integrate vertical motion. Gravity per-second, dt in s.
        const dt = stepMs / 1000;
        const GRAVITY_PER_SEC = 1500;
        if (localPlayer.car.z > 0 || localPlayer.car.vz !== 0) {
            localPlayer.car.vz -= GRAVITY_PER_SEC * dt;
            localPlayer.car.z += localPlayer.car.vz * dt;
            if (localPlayer.car.z <= 0) {
                localPlayer.car.z = 0;
                localPlayer.car.vz = 0;
                localPlayer.car.velocity = localPlayer.car.velocity.mult(0.95);
            }
        }

        // Skip wall collisions while airborne.
        if (localPlayer.car.z <= 0) {
            const wallHit = g.track.getWallHit(localPlayer.car);
            if (wallHit !== null) {
                localPlayer.car.velocity = localPlayer.car.velocity.mult(0.99);
                const pushBack = wallHit.normalVector.mult(
                    Math.abs(localPlayer.car.carType.dimensions.length / 2 - wallHit.distance) * 0.4,
                );
                localPlayer.car.position = localPlayer.car.position.add(pushBack.mult(4));
                localPlayer.car.velocity = localPlayer.car.velocity.add(pushBack);
                localPlayer.score.endDrift();
            }
        }

        // Dynamic zoom based on speed.
        g.worldScale = g.zoom.update(localPlayer.car.velocity.mag());
        g.camera.setScale(g.worldScale);

        // Particles
        if (g.particleSystem) {
            const players = g.playerManager.getPlayers();
            const carVelNearFn = (x: number, y: number) => {
                let nearestCar: { velocity: { x: number; y: number } } | null = null;
                let nearestDist = 200;
                for (const player of Object.values(players) as Array<{ car: { position: { x: number; y: number }; velocity: { x: number; y: number } } }>) {
                    const dist = Math.hypot(player.car.position.x - x, player.car.position.y - y);
                    if (dist < nearestDist) {
                        nearestCar = player.car;
                        nearestDist = dist;
                    }
                }
                return nearestCar ? { vx: nearestCar.velocity.x, vy: nearestCar.velocity.y } : null;
            };
            const viewRect = {
                x: -g.camera.position.x,
                y: -g.camera.position.y,
                w: g.canvasSize.width / g.worldScale,
                h: g.canvasSize.height / g.worldScale,
            };
            g.particleSystem.update(stepMs, carVelNearFn, viewRect);
        }
    }

    render(now: number = performance.now()): void {
        const g = this.g;
        const renderDtMs = this.lastRenderT > 0 ? Math.max(0, now - this.lastRenderT) : 1000 / 60;
        this.lastRenderT = now;
        // E21 / E36.1 — recompute light + atmosphere + shadow strength
        // every render frame so the slider override applies even when
        // the sim loop is paused.
        g.dayCycle.derive();

        if (g.modeManager?.isBuildMode()) {
            g.editorManager?.render();
            return;
        }

        const localPlayer = g.playerManager.getLocalPlayer();
        const players = g.playerManager.getPlayers();
        // E61.3 — rendering does not wait for the server either.
        if (!players || !localPlayer || !g.worldRenderer) return;

        // P058 — interpolate the local car between the last two physics
        // ticks so its visible pose stays smooth at vsync rates.
        const car = localPlayer.car;
        const alpha = g.loop ? Math.max(0, Math.min(1, g.loop.getInterpAlpha())) : 1;
        const savedX = car.position.x;
        const savedY = car.position.y;
        const savedA = car.angle;
        if (alpha < 1) {
            car.position.x = car.prevPos.x + (savedX - car.prevPos.x) * alpha;
            car.position.y = car.prevPos.y + (savedY - car.prevPos.y) * alpha;
            let dA = savedA - car.prevAngle;
            while (dA > Math.PI) dA -= Math.PI * 2;
            while (dA < -Math.PI) dA += Math.PI * 2;
            car.angle = car.prevAngle + dA * alpha;
        }

        g.camera.setScale(g.worldScale);
        g.camera.moveTowards(car.position, renderDtMs);

        const serverNow = g.net.getServerTime();
        // E52.4 — adaptive delay (2×p90 snapshot gap, clamped 60–200 ms)
        // instead of the fixed 100 ms.
        const renderTime = serverNow - g.net.getInterpolationDelayMs();
        g.playerManager.interpolateRemotes(renderTime, renderTime - 1000, g.net.socketId, serverNow);
        const trailRenderTimeMs = renderTime;

        g.checkIdlePlayers();

        // E13.5 — uniform alpha-fade wash for trails.
        if (g.trailsOverdrawCounter > 200) {
            g.trailsOverdrawCounter = 0;
            for (const [, trailsCanvas] of g.trailsByLayer) {
                trailsCanvas.fadeOut(0.04);
            }
        } else {
            g.trailsOverdrawCounter += 1;
        }

        const noDaytime = (window as unknown as { __SWAYTRACE_NODAYTIME__?: boolean }).__SWAYTRACE_NODAYTIME__;

        g.worldRenderer.drawFrame(g.ctx, {
            localPlayer,
            players,
            showCheckpoints: g.showCheckpoints,
            lapCounter: g.playerManager.getLapCounter(),
            track: g.track,
            worldScale: g.worldScale,
            frameStepMs: g._lastStepMs,
            trailRenderTimeMs,
            decorations: g.decorations,
            localPlayerLayer: localPlayer.car.layer ?? 0,
            // E47 — car-occlusion split. While on a ramp, split at the
            // ramp's HIGH layer so the ramp surface (drawn at the high
            // layer) stays UNDER the car in both directions; the car
            // sits ON the ramp instead of clipping under it (going down).
            // Off-ramp this equals car.layer (the E46 split point).
            carOcclusionLayer: g.layerTransitions?.rampHiForPoint(car.position.x, car.position.y)
                ?? (localPlayer.car.layer ?? 0),
            deepBackground: g.deepBackgroundConfig,
            layerTransitions: g.layerTransitions,
            light: noDaytime ? undefined : g.dayCycle.getCurrentLight(),
            atmosphere: noDaytime ? undefined : g.dayCycle.getCurrentAtmosphere(),
            shadowStrength: g.dayCycle.getCurrentShadowStrength(),
            backgroundLayers: g.currentBackgroundLayers,
            collectibles: COLLECTIBLES_ENABLED ? g.collectibleController.getActive() : undefined,
            ghostFrame: g.sampleGhostFrame(),
            streetLamps: g.track.getStreetLamps(),
            nightStrength: noDaytime
                ? 0
                : Math.max(0, Math.min(1, 1 - g.dayCycle.getCurrentShadowStrength())),
        });

        // P058 — restore authoritative physics pose.
        if (alpha < 1) {
            car.position.x = savedX;
            car.position.y = savedY;
            car.angle = savedA;
        }

        // UI scores
        const scores = g.playerManager.updateScoresForUI();
        g.ui.updateScores(scores);

        // HUD: best lap + current lap + boost + ghost gap
        const lapCounter = g.playerManager.getLapCounter();
        const bestLapMs = lapCounter?.getState().bestLapMs ?? null;

        let currentLapTime: number | null = null;
        if (lapCounter) {
            const state = lapCounter.getState();
            if (state.currentLapStartMs !== null) {
                currentLapTime = Date.now() - state.currentLapStartMs;
            }
        }

        const boost = {
            charge: localPlayer.boostCharge,
            max: localPlayer.BOOST_MAX,
            active: localPlayer.boostActive,
        };

        let ghostDeltaMs: number | null = null;
        if (g.ghostController) {
            const lapState = g.playerManager.getLapCounter()?.getState();
            if (lapState?.currentLapStartMs != null) {
                const lapClock = Date.now() - lapState.currentLapStartMs;
                ghostDeltaMs = g.ghostController.gapMs(localPlayer.car.position, lapClock);
            }
        }

        const lap = {
            best: bestLapMs,
            last: localPlayer.lapLastMs,
            current: currentLapTime,
            ghostDelta: ghostDeltaMs,
        };

        g.ui.updateHUD({ boost, lap });
    }
}
