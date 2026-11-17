import React, { useEffect, useState } from 'react';
import type { GameEventBus } from '../../runtime/events/GameEvents';
import { goalPrompt, lapResult, LapFinished, LapHud, LAP_RESULT_MS } from '../soloGoal';
import { tokens } from '../theme';

/** The one thing LapGoal needs from the game's event bus. */
type LapGoalEvents = Pick<GameEventBus, 'on'>;

interface LapGoalProps {
    events: LapGoalEvents;
    lap: LapHud | undefined;
    /** A room race is counting down, running or showing results. */
    racing?: boolean;
    /** Phone layout: hug the top edge and use smaller type so the car stays clear. */
    compact?: boolean;
    /** Tests only: start with a finished lap on screen. */
    initialResult?: LapFinished | null;
}

const FONT = "'Orbitron', 'SF Mono', 'Menlo', 'Consolas', monospace";

/**
 * E61.4 — top-centre, below the notices. Before the first lap it says
 * what to do; after each lap it shows the time and the difference to
 * the best lap for a few seconds, with a gold flash on a best lap.
 * Never takes pointer input, never covers the car.
 */
export default function LapGoal({ events, lap, racing = false, compact = false, initialResult = null }: LapGoalProps) {
    const [result, setResult] = useState<LapFinished | null>(initialResult);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const off = events.on('lap:finished', (ev) => {
            setResult(ev);
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => setResult(null), LAP_RESULT_MS);
        });
        return () => {
            off();
            if (timer) clearTimeout(timer);
        };
    }, [events]);

    if (racing) return null;

    const wrap: React.CSSProperties = {
        position: 'fixed',
        top: `calc(env(safe-area-inset-top, 0px) + ${compact ? 8 : 72}px)`,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 120,
        pointerEvents: 'none',
        userSelect: 'none',
        textAlign: 'center',
        fontFamily: FONT,
    };

    if (result) {
        const view = lapResult(result);
        const accent = view.isBest ? tokens.gold : tokens.text;
        const deltaColor = view.delta === null
            ? accent
            : view.delta.startsWith('-') ? tokens.good : tokens.bad;
        return (
            <div
                data-testid="lap-result"
                data-best={view.isBest ? 'true' : 'false'}
                role="status"
                style={{
                    ...wrap,
                    padding: compact ? '6px 16px' : '10px 22px',
                    borderRadius: tokens.radius,
                    background: tokens.cardBg,
                    border: view.isBest ? `1px solid ${tokens.gold}` : tokens.border,
                    boxShadow: view.isBest ? '0 0 28px rgba(255, 214, 102, 0.35)' : 'none',
                    animation: view.isBest ? 'lap-best-pop 600ms ease-out' : 'lap-result-in 200ms ease-out',
                }}
            >
                <div style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: accent }}>
                    {view.isBest ? '★ ' : ''}{view.headline}
                </div>
                <div style={{ fontSize: compact ? 24 : 34, lineHeight: 1.15, color: tokens.text, fontVariantNumeric: 'tabular-nums' }}>
                    {view.time}
                </div>
                {view.delta !== null && (
                    <div style={{ fontSize: compact ? 13 : 16, color: deltaColor, fontVariantNumeric: 'tabular-nums' }}>
                        {view.delta}s to best
                    </div>
                )}
            </div>
        );
    }

    const prompt = lap ? goalPrompt(lap) : null;
    if (!prompt) return null;
    return (
        <div
            data-testid="lap-goal-prompt"
            role="status"
            style={{
                ...wrap,
                padding: '8px 16px',
                borderRadius: tokens.pillRadius,
                background: tokens.cardBg,
                border: tokens.border,
                color: tokens.text,
                fontSize: 13,
                letterSpacing: '0.04em',
                whiteSpace: 'nowrap',
            }}
        >
            {prompt}
        </div>
    );
}
