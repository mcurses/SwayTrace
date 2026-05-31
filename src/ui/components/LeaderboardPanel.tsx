import React, { useEffect, useState } from 'react';
import { SessionClient, LeaderboardEntry } from '../../net/SessionClient';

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

    useEffect(() => {
        if (!visible || !trackName) {
            setEntries([]);
            return;
        }
        const c = client ?? new SessionClient();
        let cancelled = false;
        const fetchNow = async () => {
            const list = await c.fetchLeaderboard(trackName, 10);
            if (!cancelled) setEntries(list);
        };
        fetchNow();
        const iv = setInterval(fetchNow, REFRESH_MS);
        return () => { cancelled = true; clearInterval(iv); };
    }, [trackName, visible, client]);

    if (!visible) return null;

    return (
        <div
            data-testid="leaderboard-panel"
            style={{
                position: 'absolute',
                top: 16,
                right: 16,
                background: 'rgba(0,0,0,0.6)',
                color: '#e0e0e0',
                padding: '8px 12px',
                borderRadius: 6,
                font: '12px monospace',
                minWidth: 180,
                pointerEvents: 'auto',
                zIndex: 50,
            }}
        >
            <div style={{ borderBottom: '1px solid rgba(255,255,255,0.2)', paddingBottom: 4, marginBottom: 6 }}>
                Leaderboard
            </div>
            {entries.length === 0 && (
                <div style={{ opacity: 0.6 }}>No laps yet.</div>
            )}
            {entries.map((e, i) => (
                <div
                    key={`${e.sessionId}-${i}`}
                    style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}
                >
                    <span>{i + 1}. {e.playerName || 'anon'}</span>
                    <span>{fmtLap(e.bestMs)}</span>
                </div>
            ))}
        </div>
    );
}
