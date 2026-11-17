/**
 * E60.1 — the debug log endpoint is a development tool. On in any
 * non-production run; in production only with SWAYTRACE_DEBUG_LOG=1.
 * SWAYTRACE_DEBUG_LOG=0 switches it off everywhere.
 */
export function debugLogEnabled(env: Record<string, string | undefined>): boolean {
    if (env.SWAYTRACE_DEBUG_LOG === '1') return true;
    if (env.SWAYTRACE_DEBUG_LOG === '0') return false;
    return env.NODE_ENV !== 'production';
}
