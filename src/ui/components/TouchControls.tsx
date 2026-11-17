import React, { useEffect, useRef, useState } from 'react';
import { InputController } from '../../InputController';
import { computeJoystick, applyDeadZone, JoystickOutput } from '../../runtime/touch/joystickMath';
import { DISPLAY_FONT } from '../fonts';

/**
 * P112 — touch controls overlay for mobile racing.
 *   - RIGHT thumb: floating joystick (tap-anywhere-in-right-half).
 *     Steering = joystick X (left/right). Throttle = -joystick Y
 *     (push up to accelerate). Brake = +joystick Y (push down to brake).
 *   - LEFT thumb: HANDBRAKE — the big red button.
 *
 * Design notes:
 * - `touch-action: none` on every interactive surface so the browser
 *   doesn't swipe-scroll or zoom while the player drives.
 * - Floating joystick reduces thumb travel — the player can hold
 *   their thumb anywhere on the right and the stick anchors there.
 * - The overlay's outer div has `pointer-events: none`; only the
 *   interactive surfaces re-enable it.
 */

const JOYSTICK_RADIUS = 60;       // world units of the joystick base
const STICK_RADIUS = 28;          // inner stick draw radius
const DEAD_ZONE = 0.12;
const HANDBRAKE_BUTTON_SIZE = 110;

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
    const [hbDown, setHbDown] = useState(false);
    const firedFirstTouch = useRef(false);
    /** E61.6 — after the first steer the resting stick fades and drops its label. */
    const [usedOnce, setUsedOnce] = useState(false);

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
        // P118 — absolute-direction steering. The joystick vector points
        // where the player wants the car to GO in world space (push UP
        // → car turns to face up + accelerates UP); the GameLoopDriver
        // converts (aimX, aimY) + carAngle into steer + throttle each
        // frame. We zero the legacy stick-driven steer/throttle/brake
        // fields so they don't double-count with the absolute path.
        inputController.setAnalog({
            steer: 0,
            throttle: 0,
            brake: 0,
            aimX: stick.x,
            aimY: stick.y,
            aimMagnitude: stick.magnitude,
            handbrake: hbDown ? 1 : 0,
        });
    }, [joy, hbDown, inputController]);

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
        setUsedOnce(true);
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
            {/* P111 — joystick capture zone moved to the RIGHT half. */}
            <div
                data-testid="joy-zone"
                onPointerDown={onJoyPointerDown}
                onPointerMove={onJoyPointerMove}
                onPointerUp={onJoyPointerUp}
                onPointerCancel={onJoyPointerUp}
                style={{
                    position: 'absolute',
                    right: 0, top: 0,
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

            {/* E61.6 — at rest the stick is drawn where the thumb lands, so a
                first-time player sees that the right side steers. Visual
                only: touches still go to the zone above, which anchors the
                live stick wherever the thumb comes down. */}
            {!joy.active && (
                <div
                    data-testid="joy-rest"
                    aria-hidden="true"
                    style={{
                        position: 'absolute',
                        right: 'calc(env(safe-area-inset-right, 0px) + 36px)',
                        bottom: 'calc(env(safe-area-inset-bottom, 0px) + 24px)',
                        width: JOYSTICK_RADIUS * 2, height: JOYSTICK_RADIUS * 2,
                        borderRadius: '50%',
                        background: 'rgba(255,255,255,0.06)',
                        border: '2px dashed rgba(255,255,255,0.30)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        pointerEvents: 'none',
                        opacity: usedOnce ? 0.55 : 1,
                    }}
                >
                    <div
                        style={{
                            width: STICK_RADIUS * 2, height: STICK_RADIUS * 2,
                            borderRadius: '50%',
                            background: 'rgba(255,255,255,0.30)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: '#fff',
                            fontFamily: DISPLAY_FONT,
                            fontWeight: 700,
                            fontSize: 10,
                            letterSpacing: 0.5,
                        }}
                    >
                        {usedOnce ? '' : 'Steer'}
                    </div>
                </div>
            )}

            {/* P112 — left-side: single big red HANDBRAKE button. */}
            <div
                data-testid="btn-handbrake"
                {...hbHandlers}
                style={{
                    position: 'absolute',
                    left: 'calc(env(safe-area-inset-left, 0px) + 18px)',
                    bottom: 'calc(env(safe-area-inset-bottom, 0px) + 28px)',
                    width: HANDBRAKE_BUTTON_SIZE,
                    height: HANDBRAKE_BUTTON_SIZE,
                    borderRadius: '50%',
                    background: hbDown ? 'rgba(255,90,90,0.85)' : 'rgba(255,90,90,0.35)',
                    border: '2px solid rgba(255,90,90,0.85)',
                    color: '#fff',
                    fontFamily: DISPLAY_FONT,
                    fontWeight: 700,
                    fontSize: 16,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'auto',
                    touchAction: 'none',
                }}
            >
                HB
            </div>
        </div>
    );
}
