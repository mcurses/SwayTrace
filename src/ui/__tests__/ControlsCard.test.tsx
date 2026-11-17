/**
 * E61.2 — first-run controls card and the visible Menu button.
 */
import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { DEFAULT_BINDINGS } from '../../input/Controls';
import {
    CONTROLS_SEEN_KEY,
    controlRows,
    isDriveKey,
    keyLabel,
    markControlsSeen,
    shouldShowControlsCard,
} from '../controlsCard';
import ControlsCard from '../components/ControlsCard';
import RoomBadge from '../components/RoomBadge';

function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
        setItem: (k: string, v: string) => { data.set(k, v); },
    };
}

const render = (el: React.ReactElement) =>
    renderToStaticMarkup(<MantineProvider forceColorScheme="dark">{el}</MantineProvider>);

describe('controls card content (E61.2)', () => {
    it('names keys the way a keyboard shows them', () => {
        expect(keyLabel('ArrowUp')).toBe('↑');
        expect(keyLabel('ArrowLeft')).toBe('←');
        expect(keyLabel('Space')).toBe('Space');
        expect(keyLabel('KeyW')).toBe('W');
        expect(keyLabel('ShiftRight')).toBe('Right Shift');
    });

    it('keyboard rows come from the real bindings', () => {
        const rows = controlRows('keyboard');
        const byAction = Object.fromEntries(rows.map(r => [r.action, r]));
        expect(byAction.steer.keys).toEqual(['←', '→']);
        expect(byAction.accelerate.keys).toEqual(['↑']);
        expect(byAction.brake.keys).toEqual(['↓']);
        expect(byAction.handbrake.keys).toEqual(['Space']);
        // A changed binding changes the card.
        const custom = { ...DEFAULT_BINDINGS, LEFT: ['KeyA'], RIGHT: ['KeyD'] };
        expect(controlRows('keyboard', custom).find(r => r.action === 'steer')!.keys).toEqual(['A', 'D']);
    });

    it('does not advertise a boost key: boost fires on its own today', () => {
        for (const device of ['keyboard', 'touch'] as const) {
            const boost = controlRows(device).find(r => r.action === 'boost')!;
            expect(boost.keys).toEqual([]);
            expect(boost.label).toMatch(/on its own|automatic/i);
        }
    });

    it('touch rows describe the stick and the handbrake button, no keys', () => {
        const rows = controlRows('touch');
        expect(rows.find(r => r.action === 'steer')!.label).toMatch(/right thumb/i);
        expect(rows.find(r => r.action === 'handbrake')!.label).toMatch(/HB/);
        expect(rows.every(r => r.keys.length === 0)).toBe(true);
    });

    it('a drive key is any key bound to driving, nothing else', () => {
        expect(isDriveKey('ArrowUp')).toBe(true);
        expect(isDriveKey('Space')).toBe(true);
        expect(isDriveKey('Escape')).toBe(false);
        expect(isDriveKey('KeyT')).toBe(false);
    });
});

describe('controls card is shown once (E61.2)', () => {
    it('shows for a first-time visitor and not after it was seen', () => {
        const storage = memoryStorage();
        expect(shouldShowControlsCard(storage)).toBe(true);
        markControlsSeen(storage);
        expect(storage.getItem(CONTROLS_SEEN_KEY)).toBe('1');
        expect(shouldShowControlsCard(storage)).toBe(false);
    });

    it('still shows when storage is unavailable or throws', () => {
        expect(shouldShowControlsCard(null)).toBe(true);
        const broken = {
            getItem: () => { throw new Error('denied'); },
            setItem: () => { throw new Error('denied'); },
        };
        expect(shouldShowControlsCard(broken)).toBe(true);
        expect(() => markControlsSeen(broken)).not.toThrow();
    });

    it('renders the card for a first-time visitor with the keyboard keys', () => {
        const html = render(<ControlsCard events={undefined} device="keyboard" storage={memoryStorage()} />);
        expect(html).toContain('data-testid="controls-card"');
        expect(html).toContain('←');
        expect(html).toContain('Space');
        expect(html).toContain('data-testid="controls-card-dismiss"');
        expect(html).toMatch(/Esc/); // tells where the menu is
    });

    it('renders nothing for a returning visitor', () => {
        const html = render(
            <ControlsCard events={undefined} device="keyboard" storage={memoryStorage({ [CONTROLS_SEEN_KEY]: '1' })} />,
        );
        expect(html).not.toContain('controls-card');
    });

    it('renders the touch wording on a touch device', () => {
        const html = render(<ControlsCard events={undefined} device="touch" storage={memoryStorage()} />);
        expect(html).toMatch(/right thumb/i);
        expect(html).not.toContain('Space');
    });
});

describe('menu button (E61.2)', () => {
    it('the desktop corner button says Menu, not only a key hint', () => {
        const html = render(<RoomBadge controller={null} events={undefined} />);
        expect(html).toContain('data-testid="room-badge"');
        expect(html).toMatch(/>Menu</);
    });
});
