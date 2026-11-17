/**
 * E60.6 — the secret that signs account tokens.
 *
 * Without one the server makes up a secret per boot, which is fine for
 * development and wrong for a public server: every restart would log
 * everyone out, and nobody would notice the missing setting. In
 * production the server therefore refuses to start without it.
 */
export type AuthSecretResult =
    | { ok: true; secret: string; generated: boolean }
    | { ok: false; reason: string };

export const MIN_AUTH_SECRET_LENGTH = 32;

export function resolveAuthSecret(
    env: Record<string, string | undefined>,
    generate: () => string,
): AuthSecretResult {
    const given = (env.SWAYTRACE_AUTH_SECRET ?? '').trim();
    const isProd = env.NODE_ENV === 'production';
    if (given) {
        if (isProd && given.length < MIN_AUTH_SECRET_LENGTH) {
            return { ok: false, reason: `SWAYTRACE_AUTH_SECRET is shorter than ${MIN_AUTH_SECRET_LENGTH} characters` };
        }
        return { ok: true, secret: given, generated: false };
    }
    if (isProd) {
        return { ok: false, reason: 'SWAYTRACE_AUTH_SECRET is not set' };
    }
    return { ok: true, secret: generate(), generated: true };
}
