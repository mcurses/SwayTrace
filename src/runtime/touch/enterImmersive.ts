/**
 * E42.6 — request fullscreen and best-effort lock to landscape on
 * the first user gesture (most browsers refuse both without one).
 *
 * Wrapped in try/catch so unsupported devices (iOS Safari outside
 * standalone PWA, some embedded WebViews) fail silently — the
 * PortraitHint overlay then handles the UX for cases where the
 * lock didn't take.
 */
export function enterImmersive(): void {
    try {
        const root = document.documentElement;
        if (!document.fullscreenElement && root.requestFullscreen) {
            root.requestFullscreen().catch(() => undefined);
        }
    } catch { /* ignore */ }
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const so = (screen as any).orientation;
        if (so && typeof so.lock === 'function') {
            so.lock('landscape').catch(() => undefined);
        }
    } catch { /* ignore */ }
}
