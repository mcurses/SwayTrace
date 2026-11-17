/**
 * E65.4 — Sign in with Apple for the web: settings, the ES256 client
 * secret, the id_token checks and the name Apple sends on first sign-in.
 * Only Node's `crypto`; no extra dependency.
 *
 * The private key never leaves this module's KeyObject: it is not logged,
 * not put into a warning, not returned.
 */

import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { stringField } from './authService';

export const APPLE_ISSUER = 'https://appleid.apple.com';
export const APPLE_AUTHORIZE_URL = 'https://appleid.apple.com/auth/authorize';
export const APPLE_TOKEN_URL = 'https://appleid.apple.com/auth/token';

/** Lifetime of a client secret we make; Apple allows up to six months. */
const CLIENT_SECRET_LIFETIME_SEC = 30 * 60;
/** A cached client secret is replaced this long before it expires. */
const CLIENT_SECRET_RENEW_BEFORE_SEC = 5 * 60;
/** How far in the future an id_token's `iat` may lie (clock skew). */
const ID_TOKEN_IAT_SKEW_SEC = 60;
const NAME_MAX = 32;

export interface AppleConfig {
    teamId: string;
    servicesId: string;
    keyId: string;
    privateKey: KeyObject;
}

export interface AppleEnv {
    [key: string]: string | undefined;
}

const SETTING_NAMES = ['APPLE_TEAM_ID', 'APPLE_SERVICES_ID', 'APPLE_KEY_ID'] as const;

/**
 * Apple's settings, or null with a warning to log. No Apple setting at all
 * gives null without a warning (Apple simply not wanted). The warning
 * names settings and never contains the key.
 */
export function loadAppleConfig(
    env: AppleEnv, readFile: (path: string) => string,
): { config: AppleConfig | null; warning?: string } {
    const inline = env.APPLE_PRIVATE_KEY ?? '';
    const keyPath = env.APPLE_PRIVATE_KEY_PATH ?? '';
    const anySet = SETTING_NAMES.some((k) => env[k]) || inline !== '' || keyPath !== '';
    if (!anySet) return { config: null };

    const missing: string[] = SETTING_NAMES.filter((k) => !env[k]);
    if (!inline && !keyPath) missing.push('APPLE_PRIVATE_KEY or APPLE_PRIVATE_KEY_PATH');
    if (missing.length > 0) {
        return { config: null, warning: `Apple sign-in is off: missing ${missing.join(', ')}` };
    }

    let pem: string;
    if (inline) {
        // A key pasted into an env file usually has its line breaks as `\n`.
        pem = inline.replace(/\\n/g, '\n');
    } else {
        try {
            pem = readFile(keyPath);
        } catch {
            return { config: null, warning: 'Apple sign-in is off: the key file in APPLE_PRIVATE_KEY_PATH could not be read' };
        }
    }

    let privateKey: KeyObject;
    try {
        privateKey = createPrivateKey(pem);
    } catch {
        return { config: null, warning: 'Apple sign-in is off: the Apple private key is not a readable PEM key' };
    }
    if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
        return { config: null, warning: 'Apple sign-in is off: the Apple private key is not a P-256 (ES256) key' };
    }
    return {
        config: {
            teamId: env.APPLE_TEAM_ID ?? '',
            servicesId: env.APPLE_SERVICES_ID ?? '',
            keyId: env.APPLE_KEY_ID ?? '',
            privateKey,
        },
    };
}

const b64url = (obj: unknown): string => Buffer.from(JSON.stringify(obj)).toString('base64url');

/** The client secret Apple's token endpoint wants: an ES256 JWT signed with the key. */
export function makeAppleClientSecret(cfg: AppleConfig, nowSec: number, lifetimeSec: number): { jwt: string; exp: number } {
    const exp = nowSec + lifetimeSec;
    const head = b64url({ alg: 'ES256', kid: cfg.keyId });
    const body = b64url({ iss: cfg.teamId, iat: nowSec, exp, aud: APPLE_ISSUER, sub: cfg.servicesId });
    const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key: cfg.privateKey, dsaEncoding: 'ieee-p1363' });
    return { jwt: `${head}.${body}.${signature.toString('base64url')}`, exp };
}

/** A client secret made once and reused until shortly before it expires. */
export class AppleClientSecret {
    private current: { jwt: string; exp: number } | null = null;

    constructor(private readonly cfg: AppleConfig, private readonly nowMs: () => number) {}

    get(): string {
        const nowSec = Math.floor(this.nowMs() / 1000);
        if (!this.current || nowSec >= this.current.exp - CLIENT_SECRET_RENEW_BEFORE_SEC) {
            this.current = makeAppleClientSecret(this.cfg, nowSec, CLIENT_SECRET_LIFETIME_SEC);
        }
        return this.current.jwt;
    }
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
    const parts = jwt.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    try {
        const parsed: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

/**
 * Checks the id_token that came back from Apple's token endpoint (never
 * one from the browser): issuer, audience, expiry, issue time and nonce.
 * The signature is not checked; see E65 NOTES (S65.4) for why.
 */
export function checkAppleIdToken(
    idToken: string, want: { clientId: string; nonce: string; nowSec: number },
): { sub: string } | null {
    const claims = decodeJwtPayload(idToken);
    if (!claims) return null;
    if (claims.iss !== APPLE_ISSUER) return null;
    const aud = claims.aud;
    const audOk = typeof aud === 'string' ? aud === want.clientId
        : Array.isArray(aud) && aud.includes(want.clientId);
    if (!audOk) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= want.nowSec) return null;
    if (typeof claims.iat === 'number' && claims.iat > want.nowSec + ID_TOKEN_IAT_SKEW_SEC) return null;
    // Apple's documented rule: a nonce that is present must match; a missing
    // one fails only when Apple says the browser supports nonces
    // (`nonce_supported`), since some Safari sign-ins come back without it.
    if (claims.nonce !== undefined) {
        if (!want.nonce || claims.nonce !== want.nonce) return null;
    } else if (claims.nonce_supported === true || claims.nonce_supported === 'true') {
        return null;
    }
    const sub = stringField(claims, 'sub');
    return sub ? { sub } : null;
}

/** A display name made safe: no control characters, trimmed, at most 32 characters. */
export function cleanDisplayName(raw: string): string {
    return raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
}

/**
 * The name from the `user` field Apple posts on the first sign-in only
 * (`{"name":{"firstName","lastName"},"email"}`). The email is not read.
 */
export function appleNameFromUserField(raw: string): string {
    if (!raw) return '';
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { return ''; }
    const name: unknown = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>).name : null;
    const full = [stringField(name, 'firstName'), stringField(name, 'lastName')].map((s) => s.trim()).filter(Boolean).join(' ');
    return cleanDisplayName(full);
}

/** "Player <4 hex>" from the Apple `sub`, for an account with no name at all. */
export function neutralName(sub: string): string {
    return `Player ${createHash('sha256').update(sub).digest('hex').slice(0, 4)}`;
}
