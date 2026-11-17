/**
 * Minimal editor toast — bottom-center, auto-dismisses, no deps.
 *
 * Use for short, transient feedback ("Saved", "Need 2+ nodes selected").
 * Not a replacement for modals on destructive actions — use confirm()
 * for those.
 */

export type ToastKind = 'info' | 'success' | 'warn' | 'error';

const KIND_BG: Record<ToastKind, string> = {
    info: 'rgba(40,40,40,0.95)',
    success: 'rgba(33,109,52,0.95)',
    warn: 'rgba(155,109,30,0.95)',
    error: 'rgba(150,40,40,0.95)',
};

const STACK_ID = 'editor-toast-stack';
// E32.6 — host div lives inside a <PanelSlot anchor="BC"> in
// EditorChrome.tsx; toast no longer owns its own position:fixed.
// If a toast fires before EditorChrome mounts (early init / play mode
// path), we fall back to document.body so nothing silently swallows
// the message; the next ensureStack() picks up the slot host.
const HOST_ID = 'editor-toast-host';

function ensureStack(): HTMLDivElement {
    let stack = document.getElementById(STACK_ID) as HTMLDivElement | null;
    if (stack && stack.isConnected) return stack;
    stack = document.createElement('div');
    stack.id = STACK_ID;
    stack.style.cssText = [
        'display: flex',
        'flex-direction: column-reverse',
        'gap: 6px',
    ].join(';');
    const host = document.getElementById(HOST_ID) ?? document.body;
    host.appendChild(stack);
    return stack;
}

export function showToast(message: string, kind: ToastKind = 'info', durationMs = 2500): void {
    const stack = ensureStack();
    const el = document.createElement('div');
    el.textContent = message;
    el.style.cssText = [
        `background: ${KIND_BG[kind]}`,
        'color: #f0f0f0',
        'padding: 8px 14px',
        'border-radius: 6px',
        'font-family: monospace',
        'font-size: 12px',
        'box-shadow: 0 2px 8px rgba(0,0,0,0.4)',
        'opacity: 0',
        'transition: opacity 120ms ease-out',
        // S63.10 — a toast only informs; clicks pass through to the canvas
        // (it used to swallow clicks on nodes under the bottom centre).
        'pointer-events: none',
        'max-width: 480px',
    ].join(';');
    stack.appendChild(el);
    // Force reflow so the opacity transition runs.
    void el.offsetWidth;
    el.style.opacity = '1';
    window.setTimeout(() => {
        el.style.opacity = '0';
        window.setTimeout(() => el.remove(), 180);
    }, durationMs);
}
