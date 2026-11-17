import React, { useEffect, useRef, useState } from 'react';
import { DISPLAY_FONT, tokens } from '../theme';

const CLOCK_FONT = `700 26px ${DISPLAY_FONT}`;
import { GameEventBus } from '../../runtime/events/GameEvents';
import type { RaceSnapshot, RacePhase } from '../../server/raceMachine';

/**
 * E53.3/53.4 — in-race HUD: countdown (3-2-1-GO), race clock, live
 * standings, results overlay. Self-positioned (fixed) so it needs no
 * PanelSlot plumbing; everything is pointer-transparent except the
 * results card (click to dismiss).
 *
 * Data flow: race snapshots via the `race:updated` bus event; the
 * clock-derived values (effective phase, ms remaining) via the
 * `getRaceView` closure polled every 100 ms — countdown numbers flip on the synced
 * server deadline, not on server pushes.
 */

export interface RaceView {
    snapshot: RaceSnapshot | null;
    effectivePhase: RacePhase;
    msUntilPhaseEnd: number;
}

function fmtClock(ms: number): string {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total - m * 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtLap(ms: number | null): string {
    if (ms === null) return '—';
    const totalSec = ms / 1000;
    const m = Math.floor(totalSec / 60);
    const s = (totalSec - m * 60).toFixed(3);
    return m > 0 ? `${m}:${s.padStart(6, '0')}` : `${s}s`;
}

export default function RaceHUD({ events, getRaceView, localPlayerId, lockedCar = null }: {
    events: GameEventBus | undefined;
    getRaceView: (() => RaceView) | undefined;
    localPlayerId: string;
    /** E55.3 — fixed-car rooms: show the car once in the header, keep rows clean. */
    lockedCar?: string | null;
}) {
    const [snapshot, setSnapshot] = useState<RaceSnapshot | null>(null);
    const [view, setView] = useState<RaceView | null>(null);
    const [resultsDismissed, setResultsDismissed] = useState(false);
    const goFlashUntil = useRef(0);
    const prevEffective = useRef<RacePhase>('lobby');

    useEffect(() => {
        if (!events) return;
        return events.on('race:updated', (ev) => {
            setSnapshot(ev.race);
            if (ev.race.phase === 'countdown') setResultsDismissed(false);
        });
    }, [events]);

    useEffect(() => {
        if (!getRaceView) return;
        const iv = setInterval(() => {
            const v = getRaceView();
            if (v.effectivePhase === 'racing' && prevEffective.current === 'countdown') {
                goFlashUntil.current = Date.now() + 900;
            }
            prevEffective.current = v.effectivePhase;
            setView(v);
        }, 100);
        return () => clearInterval(iv);
    }, [getRaceView]);

    if (!snapshot || !view) return null;
    const phase = view.effectivePhase;

    const centerStyle: React.CSSProperties = {
        position: 'fixed', left: '50%', top: '38%', transform: 'translate(-50%, -50%)',
        pointerEvents: 'none', textAlign: 'center', zIndex: 1200,
        fontFamily: DISPLAY_FONT, color: '#fff',
        textShadow: '0 2px 12px rgba(0,0,0,0.8)',
    };

    const showGo = Date.now() < goFlashUntil.current;

    return (
        <>
            {phase === 'countdown' && (
                <div data-testid="race-countdown" style={centerStyle}>
                    <div style={{ fontSize: 110, fontWeight: 800 }}>
                        {Math.max(1, Math.ceil(view.msUntilPhaseEnd / 1000))}
                    </div>
                    <div style={{ fontSize: 18, opacity: 0.85 }}>get ready…</div>
                </div>
            )}
            {phase === 'racing' && showGo && (
                <div data-testid="race-go" style={{ ...centerStyle, color: '#6f6' }}>
                    <div style={{ fontSize: 110, fontWeight: 800 }}>GO!</div>
                </div>
            )}

            {phase === 'racing' && (
                <div
                    data-testid="race-clock"
                    style={{
                        position: 'fixed', left: '50%', top: 8, transform: 'translateX(-50%)',
                        pointerEvents: 'none', zIndex: 1100,
                        font: CLOCK_FONT,
                        color: view.msUntilPhaseEnd < 30_000 ? '#ff5555' : '#fff',
                        textShadow: '0 1px 6px rgba(0,0,0,0.8)',
                    }}
                >
                    {fmtClock(view.msUntilPhaseEnd)}
                </div>
            )}

            {(phase === 'racing') && snapshot.standings.length > 0 && (
                <div
                    data-testid="race-standings"
                    style={{
                        position: 'fixed', right: 10, top: 110, zIndex: 1100,
                        pointerEvents: 'none',
                        background: tokens.cardBg, border: tokens.border, borderRadius: tokens.radius, padding: '8px 12px',
                        font: '12px monospace', color: tokens.text, minWidth: 190,
                    }}
                >
                    <div style={{ opacity: 0.7, marginBottom: 4 }}>
                        RACE — best lap{lockedCar ? ` · ${lockedCar}` : ''}
                    </div>
                    {snapshot.standings.map((s, i) => (
                        <div
                            key={s.playerId}
                            style={{
                                display: 'flex', justifyContent: 'space-between', gap: 10,
                                opacity: s.left ? 0.45 : 1,
                                color: s.playerId === localPlayerId ? tokens.gold : undefined,
                            }}
                        >
                            <span>
                                {i + 1}. {s.playerName || 'player'}
                                {!lockedCar && s.carType && (
                                    <span style={{ opacity: 0.55 }}> · {s.carType}</span>
                                )}
                            </span>
                            <span>{fmtLap(s.bestLapMs)}</span>
                        </div>
                    ))}
                </div>
            )}

            {phase === 'results' && !resultsDismissed && (
                <div
                    data-testid="race-results"
                    onClick={() => setResultsDismissed(true)}
                    style={{
                        position: 'fixed', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
                        zIndex: 1300, pointerEvents: 'auto', cursor: 'pointer',
                        background: tokens.cardBg, border: tokens.border, borderRadius: tokens.radius,
                        padding: '18px 26px', minWidth: 320,
                        font: '14px monospace', color: tokens.text,
                        boxShadow: tokens.shadow,
                    }}
                >
                    <div style={{ fontFamily: DISPLAY_FONT, fontSize: 20, fontWeight: 700, marginBottom: 10, textAlign: 'center' }}>
                        RESULTS{lockedCar ? ` — ${lockedCar}` : ''}
                    </div>
                    {snapshot.standings.length === 0 && (
                        <div style={{ opacity: 0.7, textAlign: 'center' }}>no laps driven</div>
                    )}
                    {snapshot.standings.map((s, i) => (
                        <div
                            key={s.playerId}
                            style={{
                                display: 'flex', justifyContent: 'space-between', gap: 16,
                                padding: '3px 0',
                                opacity: s.left ? 0.45 : 1,
                                color: s.playerId === localPlayerId ? tokens.gold : undefined,
                                borderTop: i === 0 ? undefined : '1px solid rgba(255,255,255,0.08)',
                            }}
                        >
                            <span>
                                {i + 1}. {s.playerName || 'player'}{s.left ? ' (left)' : ''}
                                {!lockedCar && s.carType && (
                                    <span style={{ opacity: 0.55 }}> · {s.carType}</span>
                                )}
                            </span>
                            <span>{s.lapCount} lap{s.lapCount === 1 ? '' : 's'}</span>
                            <span>{fmtLap(s.bestLapMs)}</span>
                        </div>
                    ))}
                    <div style={{ opacity: 0.5, marginTop: 10, fontSize: 11, textAlign: 'center' }}>
                        click to dismiss — back to lobby shortly
                    </div>
                </div>
            )}
        </>
    );
}
