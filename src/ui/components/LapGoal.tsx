import React, { useEffect, useState } from 'react';
import { goalPrompt, lapResult, LapFinished, LapHud, LAP_RESULT_MS } from '../soloGoal';

interface LapGoalEvents {
    on(type: 'lap:finished', handler: (ev: LapFinished) => void): () => void;
}

interface LapGoalProps {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    events: LapGoalEvents | { on: (...args: any[]) => () => void };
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
        const off = (events as LapGoalEvents).on('lap:finished', (ev) => {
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
        const accent = view.isBest ? 'rgb(255, 214, 102)' : 'rgb(225, 228, 235)';
        const deltaColor = view.delta === null
            ? accent
            : view.delta.startsWith('-') ? 'rgb(120, 220, 140)' : 'rgb(235, 130, 130)';
        return (
            <div
                data-testid="lap-result"
                data-best={view.isBest ? 'true' : 'false'}
                role="status"
                style={{
                    ...wrap,
                    padding: compact ? '6px 16px' : '10px 22px',
                    borderRadius: 10,
                    background: 'rgba(14, 15, 20, 0.82)',
                    border: `1px solid ${view.isBest ? 'rgba(255, 214, 102, 0.75)' : 'rgba(255, 255, 255, 0.14)'}`,
                    boxShadow: view.isBest ? '0 0 28px rgba(255, 214, 102, 0.35)' : 'none',
                    animation: view.isBest ? 'lap-best-pop 600ms ease-out' : 'lap-result-in 200ms ease-out',
                }}
            >
                <div style={{ fontSize: 12, letterSpacing: '0.14em', textTransform: 'uppercase', color: accent }}>
                    {view.isBest ? '★ ' : ''}{view.headline}
                </div>
                <div style={{ fontSize: compact ? 24 : 34, lineHeight: 1.15, color: 'white', fontVariantNumeric: 'tabular-nums' }}>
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
                borderRadius: 999,
                background: 'rgba(14, 15, 20, 0.7)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                color: 'rgba(235, 238, 245, 0.92)',
                fontSize: 13,
                letterSpacing: '0.04em',
                whiteSpace: 'nowrap',
            }}
        >
            {prompt}
        </div>
    );
}
