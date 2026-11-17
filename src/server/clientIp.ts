/**
 * E60.1 — which address counts as "the client" for per-IP limits.
 *
 * `X-Forwarded-For` is a list the CLIENT can prepend to; only the last
 * entry was written by our own proxy (nginx `$proxy_add_x_forwarded_for`
 * appends the address it saw). So: trust the header only when the
 * direct peer is a local proxy, and then take the right-most entry.
 */

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function isLoopback(address: string | undefined | null): boolean {
    return typeof address === 'string' && LOOPBACK.has(address);
}

export function resolveClientIp(
    remoteAddress: string | undefined | null,
    forwardedFor: unknown,
): string {
    const direct = typeof remoteAddress === 'string' && remoteAddress.length > 0 ? remoteAddress : 'unknown';
    if (!isLoopback(remoteAddress)) return direct;
    const header = Array.isArray(forwardedFor) ? forwardedFor[forwardedFor.length - 1] : forwardedFor;
    if (typeof header !== 'string' || header.length === 0) return direct;
    const parts = header.split(',').map((p) => p.trim()).filter((p) => p.length > 0);
    return parts.length > 0 ? parts[parts.length - 1] : direct;
}
