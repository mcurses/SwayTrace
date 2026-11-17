/**
 * E61.5 — a failed multiplayer call says why, in words a player can act
 * on. The server already sends a `reason`; until now the client threw it
 * away and every failure looked like "nothing happened".
 */

export type FailedAction = 'host' | 'join' | 'start' | 'rooms';

export type Failure =
    | { network: true }
    | { status: number; reason?: string };

export const SERVER_UNREACHABLE = "Can't reach the game server. Check your connection and try again.";

const WHAT: Record<FailedAction, string> = {
    host: "Couldn't create the room",
    join: "Couldn't join the room",
    start: "Couldn't start the race",
    rooms: "Couldn't load the room list",
};

export function failureText(action: FailedAction, failure: Failure): string {
    if ('network' in failure) return SERVER_UNREACHABLE;
    const { status } = failure;
    const reason = (failure.reason ?? '').trim();

    if (status === 401) return 'Your session is no longer valid. Reload the page and try again.';
    if (status === 429) return 'Too many requests. Wait a moment and try again.';
    if (status === 404) return 'That room no longer exists.';

    const full = /^room full \((\d+)\)$/.exec(reason);
    if (full) return `That room is full (${full[1]} players).`;
    if (/^at room cap/.test(reason)) return 'There are too many rooms on the server right now. Try again later.';
    if (action === 'start' && status === 409) return 'A race is already running in this room.';
    if (action === 'start' && status === 403) return 'Only the host can start a race.';

    if (reason) return `${WHAT[action]}: ${reason.replace(/\.$/, '')}.`;
    return `${WHAT[action]} (server error ${status}).`;
}

/** Read the server's reason from a failed response; never throws. */
export async function failureFromResponse(
    action: FailedAction,
    res: { status: number; json: () => Promise<unknown> },
): Promise<string> {
    let reason: string | undefined;
    try {
        const body = await res.json() as { reason?: unknown } | null;
        if (body && typeof body.reason === 'string') reason = body.reason;
    } catch { /* no body */ }
    return failureText(action, { status: res.status, reason });
}
