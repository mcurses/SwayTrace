import React, { useEffect, useState } from 'react';
import { tokens } from '../theme';
import { SessionClient, LeaderboardEntry } from '../../net/SessionClient';
import { isTouchDevice } from '../../runtime/MobileEnv';

interface Props {
    trackName: string;
    /** Optional: override the default SessionClient for tests / probes. */
    client?: SessionClient;
    /** Hide the whole panel when true (e.g., UI hidden via the U-hotkey). */
    visible?: boolean;
}

const REFRESH_MS = 30_000;

function fmtLap(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) return '—';
    const totalSec = ms / 1000;
    const min = Math.floor(totalSec / 60);
    const sec = (totalSec - min * 60).toFixed(2);
    return min > 0 ? `${min}:${sec.padStart(5, '0')}` : `${sec}s`;
}

export default function LeaderboardPanel({ trackName, client, visible = true }: Props) {
    const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
    // E55.2 — per-car filter. '' = All. Options derive from the rows the
    // unfiltered board returns (only cars that actually have laps).
    const [carFilter, setCarFilter] = useState<string>('');
    const [carsSeen, setCarsSeen] = useState<string[]>([]);

    useEffect(() => {
        if (!visible || !trackName) {
            setEntries([]);
            return;
        }
        const c = client ?? new SessionClient();
        let cancelled = false;
        const fetchNow = async () => {
            const list = await c.fetchLeaderboard(trackName, 10, carFilter || undefined);
            if (cancelled) return;
            setEntries(list);
            if (!carFilter) {
                const cars = [...new Set(list.map((e) => e.carType).filter((t): t is string => !!t && t !== 'unknown'))];
                setCarsSeen(cars);
            }
        };
        fetchNow();
        const iv = setInterval(fetchNow, REFRESH_MS);
        return () => { cancelled = true; clearInterval(iv); };
    }, [trackName, visible, client, carFilter]);

    if (!visible) return null;

    // E42.5 — larger font + row height on touch so the leaderboard is
    // readable at arm's length and each entry clears the 44 px target.
    const mobile = isTouchDevice();
    const rowFont = mobile ? '15px monospace' : '12px monospace';
    const rowPad = mobile ? '6px 0' : '0';
    const rowMin = mobile ? 44 : 0;

    return (
        <div
            data-testid="leaderboard-panel"
            style={{
                background: tokens.cardBg,
                border: tokens.border,
                color: tokens.text,
                padding: mobile ? '12px 16px' : '8px 12px',
                borderRadius: tokens.radius,
                font: rowFont,
                minWidth: mobile ? '100%' : 180,
            }}
        >
            <div style={{ borderBottom: tokens.border, paddingBottom: 6, marginBottom: 8, fontWeight: 600, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>Leaderboard</span>
                {carsSeen.length > 0 && (
                    <select
                        data-testid="leaderboard-car-filter"
                        value={carFilter}
                        onChange={(e) => setCarFilter(e.currentTarget.value)}
                        style={{ background: 'rgba(255,255,255,0.1)', color: tokens.text, border: 'none', borderRadius: 4, font: 'inherit' }}
                    >
                        <option value="">all cars</option>
                        {carsSeen.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                )}
            </div>
            {entries.length === 0 && (
                <div style={{ opacity: 0.6 }}>No laps yet.</div>
            )}
            {entries.map((e, i) => (
                <div
                    key={`${e.sessionId}-${i}`}
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: rowPad,
                        minHeight: rowMin,
                        alignItems: 'center',
                    }}
                >
                    <span>
                        {i + 1}. {e.playerName || 'anon'}
                        {e.carType && e.carType !== 'unknown' && (
                            <span style={{ opacity: 0.55 }}> · {e.carType}</span>
                        )}
                    </span>
                    <span>{fmtLap(e.bestMs)}</span>
                </div>
            ))}
        </div>
    );
}
