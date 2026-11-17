import { describe, expect, it } from '@jest/globals';
import { applyBridgeWizard, parseBridgeWizardInput, defaultBridgeTargetLayer } from '../bridgeWizard';
import { EditorState, BezierNode } from '../EditorState';

function node(id: string, x: number, y: number, layer = 0): BezierNode {
    return { id, x, y, type: 'corner', layer };
}

function makeState(nodes: BezierNode[]): EditorState {
    const s = new EditorState();
    s.centerPath = nodes;
    s.defaultWidth = 60;
    return s;
}

describe('applyBridgeWizard', () => {
    it('promotes every selected node to the target layer', () => {
        const state = makeState([node('a', 0, 0), node('b', 100, 0), node('c', 200, 0), node('d', 300, 0)]);
        applyBridgeWizard(state, new Set(['b', 'c']), { targetLayer: 1, kind: 'portal' });
        expect(state.centerPath.find(n => n.id === 'b')?.layer).toBe(1);
        expect(state.centerPath.find(n => n.id === 'c')?.layer).toBe(1);
        expect(state.centerPath.find(n => n.id === 'a')?.layer).toBe(0);
    });

    it('marks the first + last node of each contiguous run as a seam', () => {
        const state = makeState([node('a', 0, 0), node('b', 100, 0), node('c', 200, 0), node('d', 300, 0)]);
        applyBridgeWizard(state, new Set(['b', 'c']), { targetLayer: 1, kind: 'ramp', launchZVelocity: 800 });
        const seamB = state.seamOverrides.find(o => o.nodeId === 'b');
        const seamC = state.seamOverrides.find(o => o.nodeId === 'c');
        expect(seamB?.kind).toBe('ramp');
        expect(seamB?.launchZVelocity).toBe(800);
        expect(seamC?.kind).toBe('ramp');
        expect(seamC?.launchZVelocity).toBe(800);
    });

    it('treats disjoint selections as separate bridge runs', () => {
        const state = makeState([
            node('a', 0, 0), node('b', 100, 0), node('c', 200, 0),
            node('d', 300, 0), node('e', 400, 0), node('f', 500, 0),
        ]);
        const result = applyBridgeWizard(state, new Set(['a', 'b', 'e', 'f']), { targetLayer: 2, kind: 'portal' });
        expect(result.runs).toHaveLength(2);
        expect(result.runs[0]).toEqual(['a', 'b']);
        expect(result.runs[1]).toEqual(['e', 'f']);
        // Each run gets its own seam markers.
        const seamIds = state.seamOverrides.map(o => o.nodeId).sort();
        expect(seamIds).toEqual(['a', 'b', 'e', 'f']);
    });

    it('stamps rails (decorations) along the run when addRails is true', () => {
        const state = makeState([
            node('a', 0, 0), node('b', 100, 0), node('c', 200, 0), node('d', 300, 0),
        ]);
        const before = state.decorations.length;
        const result = applyBridgeWizard(state, new Set(['b', 'c']), {
            targetLayer: 1, kind: 'portal', addRails: true, railSpacing: 25,
        });
        expect(state.decorations.length).toBeGreaterThan(before);
        expect(result.newDecorationIds.length).toBe(state.decorations.length - before);
        // Every rail decoration sits at aboveLayer = targetLayer + 1.
        for (const id of result.newDecorationIds) {
            const d = state.decorations.find(x => x.id === id);
            expect(d?.aboveLayer).toBe(2);
        }
    });

    it('does not add rails when addRails is omitted', () => {
        const state = makeState([node('a', 0, 0), node('b', 100, 0)]);
        const result = applyBridgeWizard(state, new Set(['a', 'b']), { targetLayer: 1, kind: 'portal' });
        expect(result.newDecorationIds).toEqual([]);
        expect(state.decorations).toEqual([]);
    });
});

describe('bridge wizard input', () => {
    it('accepts a whole layer in range and an empty launch as 0', () => {
        expect(parseBridgeWizardInput('2', '')).toEqual({ ok: true, targetLayer: 2, launchZVelocity: 0 });
        expect(parseBridgeWizardInput(' 5 ', '350')).toEqual({ ok: true, targetLayer: 5, launchZVelocity: 350 });
    });

    it.each(['', 'abc', '1.5', '0', '6', '-1', 'NaN'])('refuses layer "%s"', (raw) => {
        const result = parseBridgeWizardInput(raw, '0');
        expect(result.ok).toBe(false);
    });

    it.each(['-5', '2001', 'fast'])('refuses launch velocity "%s"', (raw) => {
        expect(parseBridgeWizardInput('2', raw).ok).toBe(false);
    });

    it('suggests the next layer, never outside the allowed range', () => {
        expect(defaultBridgeTargetLayer([0, 1])).toBe(2);
        expect(defaultBridgeTargetLayer([])).toBe(1);
        expect(defaultBridgeTargetLayer([0, 5])).toBe(5);
    });
});
