/**
 * E23 — best-lap ghost feature flag + runtime persistence.
 *
 * Default ON per user 2026-05-30. URL override `?noghost=1` flips it
 * off at startup; the runtime `G` hotkey toggles it on the fly and
 * persists the choice to localStorage (`swaytrace_ghost_visible`) so
 * it survives reloads.
 *
 * Read order at boot:
 *   URL `?noghost=1`  → OFF (and persisted OFF)
 *   else if localStorage has a stored boolean → that
 *   else → ON
 */

const STORAGE_KEY = 'swaytrace_ghost_visible';

function readInitial(): boolean {
    if (typeof window === 'undefined') return true;
    try {
        const p = new URLSearchParams(window.location.search);
        if (p.get('noghost') === '1') {
            localStorage.setItem(STORAGE_KEY, 'false');
            return false;
        }
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === 'false') return false;
        if (stored === 'true') return true;
    } catch { /* ignore */ }
    return true;
}

export const GHOST_DEFAULT_ON = readInitial();

export function persistGhostVisible(visible: boolean): void {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(STORAGE_KEY, visible ? 'true' : 'false');
    } catch { /* ignore */ }
}
