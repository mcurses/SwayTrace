import { describe, expect, it, jest } from '@jest/globals';
import { HotkeyManager } from '../HotkeyManager';

function setup(buildMode: boolean) {
    const handlers = new Map<string, () => void>();
    const toggle = jest.fn();
    new HotkeyManager({
        input: {
            handleKey: (code: string, h: () => void) => handlers.set(code, h),
            handleKeyP: (h: () => void) => handlers.set('KeyP', h),
        } as any,
        ui: { setVisible: jest.fn(), setHighscoreOpen: jest.fn(), setLeaderboardOpen: jest.fn() } as any,
        events: { emit: jest.fn() } as any,
        onToggleCheckpoints: jest.fn(),
        onTogglePlayMode: toggle,
        isBuildMode: () => buildMode,
        onCreateTrackFromBestLap: jest.fn(),
        getGhostController: () => null,
    }).bind();
    return { press: (code: string) => handlers.get(code)?.(), toggle };
}

describe('HotkeyManager P key', () => {
    it('opens the editor from play mode', () => {
        const { press, toggle } = setup(false);
        press('KeyP');
        expect(toggle).toHaveBeenCalledTimes(1);
    });

    it('does not leave the editor (P is the pen tool there)', () => {
        const { press, toggle } = setup(true);
        press('KeyP');
        expect(toggle).not.toHaveBeenCalled();
    });
});
