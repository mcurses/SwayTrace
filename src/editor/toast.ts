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

function ensureStack(): HTMLDivElement {
    let stack = document.getElementById(STACK_ID) as HTMLDivElement | null;
    if (stack) return stack;
    stack = document.createElement('div');
    stack.id = STACK_ID;
    stack.style.cssText = [
        'position: fixed',
        'left: 50%',
        'bottom: 32px',
        'transform: translateX(-50%)',
        'display: flex',
        'flex-direction: column-reverse',
        'gap: 6px',
        'z-index: 3000',
        'pointer-events: none',
        'align-items: center',
    ].join(';');
    document.body.appendChild(stack);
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
        'pointer-events: auto',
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
