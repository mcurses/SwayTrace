import React, { useEffect, useRef, useState } from 'react';
import { InputController } from '../../InputController';
import { computeJoystick, applyDeadZone, JoystickOutput } from '../../runtime/touch/joystickMath';

/**
 * E42.3 — touch controls overlay for mobile racing. Left thumb: a
 * floating virtual joystick (tap-anywhere-in-left-half to spawn).
 * Right thumb: GAS + BRAKE buttons + a smaller HANDBRAKE. Outputs
 * feed `inputController.setAnalog(...)` so the car drives off the
 * same pipeline as keyboard.
 *
 * Design notes:
 * - `touch-action: none` on every interactive surface so the browser
 *   doesn't swipe-scroll or zoom while the player drives.
 * - Floating joystick reduces thumb travel — the player can hold
 *   their thumb anywhere on the left and the stick anchors there.
 * - GAS / BRAKE are large round buttons (≥ 96 px) so they're hit-
 *   able without looking down.
 * - The overlay's outer div has `pointer-events: none`; only the
 *   interactive surfaces re-enable it.
 */

const JOYSTICK_RADIUS = 60;       // world units of the joystick base
const STICK_RADIUS = 28;          // inner stick draw radius
const DEAD_ZONE = 0.12;
const GAS_BUTTON_SIZE = 110;
const BRAKE_BUTTON_SIZE = 110;
const HANDBRAKE_BUTTON_SIZE = 64;

interface JoystickState {
    active: boolean;
    pointerId: number;
    originX: number;
    originY: number;
    stickX: number;
    stickY: number;
}

const INITIAL_JOY: JoystickState = {
    active: false, pointerId: -1, originX: 0, originY: 0, stickX: 0, stickY: 0,
};

interface TouchControlsProps {
    inputController: InputController;
    /** Called on first touch — used by S42.6 for fullscreen+orientation lock. */
    onFirstTouch?: () => void;
}

export default function TouchControls({ inputController, onFirstTouch }: TouchControlsProps) {
    const [joy, setJoy] = useState<JoystickState>(INITIAL_JOY);
    const [gasDown, setGasDown] = useState(false);
    const [brakeDown, setBrakeDown] = useState(false);
    const [hbDown, setHbDown] = useState(false);
    const firedFirstTouch = useRef(false);

    // Push analog values whenever any input changes.
    useEffect(() => {
        const stick: JoystickOutput = joy.active
            ? applyDeadZone(
                computeJoystick({
                    originX: joy.originX, originY: joy.originY,
                    currentX: joy.stickX, currentY: joy.stickY,
                    maxRadius: JOYSTICK_RADIUS,
                }),
                DEAD_ZONE,
            )
            : { x: 0, y: 0, magnitude: 0, stickX: 0, stickY: 0 };
        inputController.setAnalog({
            steer: stick.x,
            throttle: gasDown ? 1 : 0,
            brake: brakeDown ? 1 : 0,
            handbrake: hbDown ? 1 : 0,
        });
    }, [joy, gasDown, brakeDown, hbDown, inputController]);

    const fireFirstTouch = () => {
        if (firedFirstTouch.current) return;
        firedFirstTouch.current = true;
        if (onFirstTouch) onFirstTouch();
    };

    // ---- Joystick handlers ----------------------------------------
    const onJoyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        (e.target as Element).setPointerCapture?.(e.pointerId);
        fireFirstTouch();
        setJoy({
            active: true,
            pointerId: e.pointerId,
            originX: e.clientX,
            originY: e.clientY,
            stickX: e.clientX,
            stickY: e.clientY,
        });
    };
    const onJoyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
        if (joy.pointerId !== e.pointerId || !joy.active) return;
        const out = computeJoystick({
            originX: joy.originX, originY: joy.originY,
            currentX: e.clientX, currentY: e.clientY,
            maxRadius: JOYSTICK_RADIUS,
        });
        setJoy(prev => ({ ...prev, stickX: out.stickX, stickY: out.stickY }));
    };
    const onJoyPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (joy.pointerId !== e.pointerId) return;
        setJoy(INITIAL_JOY);
    };

    // ---- Button handlers ------------------------------------------
    const makeButtonHandlers = (setter: (v: boolean) => void) => ({
        onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
            e.preventDefault();
            (e.target as Element).setPointerCapture?.(e.pointerId);
            fireFirstTouch();
            setter(true);
        },
        onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
            e.preventDefault();
            setter(false);
        },
        onPointerCancel: () => setter(false),
        onPointerLeave: () => setter(false),
    });

    const gasHandlers = makeButtonHandlers(setGasDown);
    const brakeHandlers = makeButtonHandlers(setBrakeDown);
    const hbHandlers = makeButtonHandlers(setHbDown);

    return (
        <div
            data-testid="touch-controls"
            style={{
                position: 'fixed',
                inset: 0,
                pointerEvents: 'none',
                zIndex: 1000,
                touchAction: 'none',
                userSelect: 'none',
                WebkitUserSelect: 'none',
            }}
        >
            {/* Joystick capture zone — left half of the screen */}
            <div
                data-testid="joy-zone"
                onPointerDown={onJoyPointerDown}
                onPointerMove={onJoyPointerMove}
                onPointerUp={onJoyPointerUp}
                onPointerCancel={onJoyPointerUp}
                style={{
                    position: 'absolute',
                    left: 0, top: 0,
                    width: '50%', height: '100%',
                    pointerEvents: 'auto',
                    touchAction: 'none',
                }}
            />
            {/* Joystick visual */}
            {joy.active && (
                <>
                    <div
                        data-testid="joy-base"
                        style={{
                            position: 'absolute',
                            left: joy.originX - JOYSTICK_RADIUS,
                            top: joy.originY - JOYSTICK_RADIUS,
                            width: JOYSTICK_RADIUS * 2, height: JOYSTICK_RADIUS * 2,
                            borderRadius: '50%',
                            background: 'rgba(255,255,255,0.10)',
                            border: '2px solid rgba(255,255,255,0.35)',
                            pointerEvents: 'none',
                        }}
                    />
                    <div
                        data-testid="joy-stick"
                        style={{
                            position: 'absolute',
                            left: joy.stickX - STICK_RADIUS,
                            top: joy.stickY - STICK_RADIUS,
                            width: STICK_RADIUS * 2, height: STICK_RADIUS * 2,
                            borderRadius: '50%',
                            background: 'rgba(255,255,255,0.55)',
                            boxShadow: '0 2px 6px rgba(0,0,0,0.35)',
                            pointerEvents: 'none',
                        }}
                    />
                </>
            )}

            {/* Right-side button cluster */}
            <div
                style={{
                    position: 'absolute',
                    right: 'calc(env(safe-area-inset-right, 0px) + 18px)',
                    bottom: 'calc(env(safe-area-inset-bottom, 0px) + 28px)',
                    display: 'flex',
                    alignItems: 'flex-end',
                    gap: 14,
                    pointerEvents: 'none',
                }}
            >
                <div
                    data-testid="btn-handbrake"
                    {...hbHandlers}
                    style={{
                        width: HANDBRAKE_BUTTON_SIZE,
                        height: HANDBRAKE_BUTTON_SIZE,
                        borderRadius: '50%',
                        background: hbDown ? 'rgba(255,200,80,0.85)' : 'rgba(255,200,80,0.30)',
                        border: '2px solid rgba(255,200,80,0.85)',
                        color: '#000',
                        fontFamily: 'Orbitron, sans-serif',
                        fontWeight: 700,
                        fontSize: 12,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'auto',
                        touchAction: 'none',
                    }}
                >
                    HB
                </div>
                <div
                    data-testid="btn-brake"
                    {...brakeHandlers}
                    style={{
                        width: BRAKE_BUTTON_SIZE,
                        height: BRAKE_BUTTON_SIZE,
                        borderRadius: '50%',
                        background: brakeDown ? 'rgba(255,90,90,0.85)' : 'rgba(255,90,90,0.35)',
                        border: '2px solid rgba(255,90,90,0.85)',
                        color: '#fff',
                        fontFamily: 'Orbitron, sans-serif',
                        fontWeight: 700,
                        fontSize: 16,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'auto',
                        touchAction: 'none',
                    }}
                >
                    BRAKE
                </div>
                <div
                    data-testid="btn-gas"
                    {...gasHandlers}
                    style={{
                        width: GAS_BUTTON_SIZE,
                        height: GAS_BUTTON_SIZE,
                        borderRadius: '50%',
                        background: gasDown ? 'rgba(80,220,120,0.85)' : 'rgba(80,220,120,0.35)',
                        border: '2px solid rgba(80,220,120,0.85)',
                        color: '#fff',
                        fontFamily: 'Orbitron, sans-serif',
                        fontWeight: 700,
                        fontSize: 18,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'auto',
                        touchAction: 'none',
                    }}
                >
                    GAS
                </div>
            </div>
        </div>
    );
}
