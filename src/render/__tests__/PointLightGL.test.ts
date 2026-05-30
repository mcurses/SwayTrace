import { describe, expect, test } from '@jest/globals';
import { projectShadowVertex, PointLightGL } from '../PointLightGL';

describe('projectShadowVertex', () => {
    test('lamp directly above caster — shadow at lamp_xy (caster sits between lamp and ground)', () => {
        // Lamp at (5, 5, 20), caster vertex at (5, 5, 10), receiver z=0.
        // The line from lamp to caster vertex is straight DOWN at x=5,y=5;
        // extended to z=0 lands at (5, 5).
        const s = projectShadowVertex({ x: 5, y: 5, z: 20 }, { x: 5, y: 5, z: 10 }, 0);
        expect(s[0]).toBeCloseTo(5, 5);
        expect(s[1]).toBeCloseTo(5, 5);
    });

    test('asymmetric — lamp (0,0,20), caster (5,0,10), receiver z=0 → shadow (10,0)', () => {
        const s = projectShadowVertex({ x: 0, y: 0, z: 20 }, { x: 5, y: 0, z: 10 }, 0);
        expect(s[0]).toBeCloseTo(10, 5);
        expect(s[1]).toBeCloseTo(0, 5);
    });

    test('parameter t > 1 always (shadow extends past the caster)', () => {
        // The internal formula is t = (Hl - Rz) / (Hl - Vz); both
        // differences positive, ratio > 1 because Hl > Vz > Rz.
        // The shadow distance from lamp is t × |caster - lamp|, so >
        // |caster - lamp|. We verify by checking the shadow is FARTHER
        // from the lamp than the caster is.
        const lamp = { x: 0, y: 0, z: 20 };
        const caster = { x: 5, y: 3, z: 10 };
        const s = projectShadowVertex(lamp, caster, 0);
        const dCaster = Math.hypot(caster.x - lamp.x, caster.y - lamp.y);
        const dShadow = Math.hypot(s[0] - lamp.x, s[1] - lamp.y);
        expect(dShadow).toBeGreaterThan(dCaster);
    });

    test('lamp z=20, caster z=10, receiver z=0 — shadow lies at 2× the lamp→caster offset', () => {
        // s = (20 - 0) / (20 - 10) = 2. shadow = lamp + 2 * (caster - lamp).
        const lamp = { x: 1, y: 1, z: 20 };
        const caster = { x: 6, y: 4, z: 10 };
        const s = projectShadowVertex(lamp, caster, 0);
        expect(s[0]).toBeCloseTo(1 + 2 * (6 - 1), 5);
        expect(s[1]).toBeCloseTo(1 + 2 * (4 - 1), 5);
    });

    test('caster co-planar with lamp returns lamp position (degenerate)', () => {
        // If caster.z === lamp.z the projection is undefined; return
        // lamp xy as a safe fallback.
        const s = projectShadowVertex({ x: 5, y: 5, z: 10 }, { x: 8, y: 2, z: 10 }, 0);
        expect(s[0]).toBe(5);
        expect(s[1]).toBe(5);
    });
});

describe('PointLightGL — no-GL fallback', () => {
    test('constructs in node (no document) without throwing; disabled', () => {
        const gl = new PointLightGL({ width: 512, height: 512 });
        expect(gl.isEnabled()).toBe(false);
        expect(() => gl.bake([], [], 0, { x: 0, y: 0, w: 100, h: 100 })).not.toThrow();
        expect(() => gl.dispose()).not.toThrow();
    });
});
