import { describe, expect, it } from '@jest/globals';

/**
 * 10.4 — preview-mode layer lift is `screenY -= layer * LIFT_PX`. The
 * world translate the editor applies inside the viewport's `scale`
 * transform is therefore `lift_world = LIFT_PX / scale`. This guarantees
 * the screen offset is constant across zoom levels — a layer-1 ribbon
 * always sits LIFT_PX pixels above its no-preview-mode position, never
 * scaling up with the zoom.
 */
function projectedScreenY(worldY: number, layer: number, scale: number, viewportYTranslate: number, LIFT_PX: number = 40): number {
    const liftWorld = LIFT_PX / scale;
    return (worldY - layer * liftWorld) * scale + viewportYTranslate;
}

describe('2.5D layer lift math', () => {
    it('layer 0 has no lift', () => {
        expect(projectedScreenY(100, 0, 1, 0)).toBe(100);
    });

    it('layer 1 lifts by LIFT_PX in screen space regardless of scale', () => {
        expect(projectedScreenY(100, 1, 1, 0)).toBe(60);    // -40
        expect(projectedScreenY(100, 1, 0.5, 0)).toBe(10);  // (100 - 80) * 0.5
        // The "lift in screen space" check: difference between layer-0 and
        // layer-1 projected Y at the same scale is exactly LIFT_PX.
        const s = 0.7;
        const t = 250;
        const layer0 = projectedScreenY(100, 0, s, t);
        const layer1 = projectedScreenY(100, 1, s, t);
        expect(layer0 - layer1).toBeCloseTo(40, 5);
    });

    it('higher layers stack additively', () => {
        const s = 1;
        const t = 0;
        const layer1 = projectedScreenY(100, 1, s, t);
        const layer3 = projectedScreenY(100, 3, s, t);
        expect(layer1 - layer3).toBeCloseTo(80, 5);
    });
});
