/**
 * E65.6 — the one place that decides which sign-in buttons a player sees,
 * in which order, and how each is labelled. The Garage, the publish
 * dialog and the report dialog all use it.
 */

/** The order buttons appear in. */
export const SIGN_IN_PROVIDER_ORDER: readonly string[] = ['discord', 'github', 'google', 'apple'];

const LABELS: Readonly<Record<string, string>> = {
    discord: 'Discord',
    github: 'GitHub',
    google: 'Google',
    apple: 'Apple',
};

/**
 * The providers to offer, from what `/auth/providers` lists: the known
 * ones in the fixed order, an unknown one after them, never the dev-only
 * fake provider (it needs a typed name and has no button).
 */
export function signInProviders(offered: readonly string[]): string[] {
    const real = offered.filter((p) => p !== 'fake');
    const known = SIGN_IN_PROVIDER_ORDER.filter((p) => real.includes(p));
    const other = real.filter((p) => !SIGN_IN_PROVIDER_ORDER.includes(p));
    return [...known, ...other];
}

export function providerLabel(provider: string): string {
    return LABELS[provider] ?? provider;
}
