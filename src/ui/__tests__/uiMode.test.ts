import { describe, expect, it } from '@jest/globals';
import { Mode } from '../../mode/ModeManager';
import { uiModeOf } from '../uiMode';

describe('uiModeOf', () => {
    it('maps the editor to build and everything else to play', () => {
        expect(uiModeOf(Mode.Build)).toBe('build');
        expect(uiModeOf(Mode.Play)).toBe('play');
        expect(uiModeOf(undefined)).toBe('play');
    });

    it('coming back from the editor is play again (Esc opens the menu again)', () => {
        const visited = [Mode.Build, Mode.Play].map(uiModeOf);
        expect(visited).toEqual(['build', 'play']);
    });
});
