/**
 * S44.2 — GL chain routing matrix (flag × support × nightStrength).
 */

import { describe, expect, it } from '@jest/globals';
import { shouldUseGLChain } from '../PerfFlags';

describe('shouldUseGLChain', () => {
    it('requires flag AND support', () => {
        expect(shouldUseGLChain({ flagOn: true, supported: true, nightStrength: 0 })).toBe(true);
        expect(shouldUseGLChain({ flagOn: false, supported: true, nightStrength: 0 })).toBe(false);
        expect(shouldUseGLChain({ flagOn: true, supported: false, nightStrength: 0 })).toBe(false);
    });

    it('S44.3 — night frames route through GL too (framebuffer lit pass)', () => {
        expect(shouldUseGLChain({ flagOn: true, supported: true, nightStrength: 0.02 })).toBe(true);
        expect(shouldUseGLChain({ flagOn: true, supported: true, nightStrength: 1 })).toBe(true);
    });
});
