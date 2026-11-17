/**
 * E60.1 — where a finished login may send the browser (and with it the
 * account token). Only the server's own origin and an explicit
 * allowlist; anything else falls back to the own origin, so a crafted
 * `?return=https://evil.example` link can no longer collect tokens.
 */

function originOf(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    try {
        const u = new URL(raw);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
        return u.origin;
    } catch {
        return null;
    }
}

export function parseOriginList(raw: string | undefined): string[] {
    return (raw ?? '').split(',')
        .map((s) => originOf(s.trim()))
        .filter((o): o is string => o !== null);
}

export function pickReturnOrigin(raw: unknown, ownOrigin: string, allowed: readonly string[]): string {
    const own = originOf(ownOrigin) ?? ownOrigin;
    const wanted = originOf(raw);
    if (wanted !== null && (wanted === own || allowed.includes(wanted))) return wanted;
    return own;
}
