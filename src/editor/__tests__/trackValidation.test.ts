import { describe, expect, it } from '@jest/globals';
import { blockingIssue, validateTrack, TrackIssue } from '../trackValidation';
import { Serializer } from '../Serializer';
import { BezierNode, TrackBundle } from '../EditorState';

function node(id: string, x: number, y: number, layer?: number): BezierNode {
    return { id, x, y, type: 'smooth', widthScale: 1, layer };
}

function bundleWith(overrides: Partial<TrackBundle>): TrackBundle {
    return { ...Serializer.createEmptyBundle(), ...overrides };
}

const START_LINE = { a: { x: 0, y: -50 }, b: { x: 0, y: 50 } };

function plainLoop(): BezierNode[] {
    return [node('a', 0, 0), node('b', 400, 0), node('c', 400, 300), node('d', 0, 300)];
}

// Eight points around two lobes; the diagonals a->b and e->f cross at the origin.
function figureEight(layerOfFirstDiagonal: number): BezierNode[] {
    return [
        node('n0', -100, -100, layerOfFirstDiagonal),
        node('n1', 100, 100, layerOfFirstDiagonal),
        node('n2', 300, 100, 0),
        node('n3', 300, -100, 0),
        node('n4', 100, -100, 0),
        node('n5', -100, 100, 0),
        node('n6', -300, 100, 0),
        node('n7', -300, -100, 0),
    ];
}

const codes = (issues: TrackIssue[]): string[] => issues.map(i => i.code);

describe('validateTrack', () => {
    it('reports a blocker for an empty track', () => {
        const issues = validateTrack(bundleWith({}));
        expect(codes(issues)).toContain('no-road');
        const road = issues.find(i => i.code === 'no-road');
        expect(road?.severity).toBe('blocker');
        expect(road?.message).toBe('There is no road yet. Place at least three points to make a loop.');
        expect(codes(issues)).not.toContain('self-crossing');
    });

    it('reports a blocker for a road with only two points', () => {
        const issues = validateTrack(bundleWith({
            centerPath: [node('a', 0, 0), node('b', 300, 0)],
            finishLine: START_LINE,
        }));
        expect(codes(issues)).toEqual(['no-road']);
    });

    it('has no issues for a plain loop with a start line', () => {
        expect(validateTrack(bundleWith({ centerPath: plainLoop(), finishLine: START_LINE }))).toEqual([]);
    });

    it('hints at a missing start line on an otherwise fine loop', () => {
        const issues = validateTrack(bundleWith({ centerPath: plainLoop() }));
        expect(issues).toHaveLength(1);
        expect(issues[0].code).toBe('no-start-line');
        expect(issues[0].severity).toBe('hint');
        expect(issues[0].message).toBe('No start line placed. Cars will start at the first point of the road.');
    });

    it('reports a figure-eight on one layer once as a self-crossing hint', () => {
        const issues = validateTrack(bundleWith({ centerPath: figureEight(0), finishLine: START_LINE }));
        expect(codes(issues)).toEqual(['self-crossing']);
        expect(issues[0].severity).toBe('hint');
        expect(issues[0].message).toBe('The road crosses itself. Make one of the two pieces a bridge, or move it.');
    });

    it('treats a crossing between different layers as a bridge', () => {
        const issues = validateTrack(bundleWith({ centerPath: figureEight(1), finishLine: START_LINE }));
        expect(codes(issues)).not.toContain('self-crossing');
    });

    it('accepts a track made only of hand-drawn walls', () => {
        const ring = [[0, 0], [400, 0], [400, 300], [0, 300]];
        const issues = validateTrack(bundleWith({ centerPath: [], manualBounds: [ring], finishLine: START_LINE }));
        expect(codes(issues)).not.toContain('no-road');
        expect(codes(issues)).not.toContain('self-crossing');
        expect(issues).toEqual([]);
    });

    it('still asks for a road when the hand-drawn walls are empty', () => {
        expect(codes(validateTrack(bundleWith({ manualBounds: [[]] })))).toContain('no-road');
    });

    it('lists blockers before hints and keeps plain wording', () => {
        const issues = validateTrack(bundleWith({}));
        expect(issues.map(i => i.severity)).toEqual(['blocker', 'hint']);
        for (const issue of issues) {
            expect(issue.message).not.toMatch(/centerline|bundle|node/i);
        }
    });
});

describe('blockingIssue', () => {
    it('returns the first blocker', () => {
        const issues = validateTrack(bundleWith({}));
        expect(blockingIssue(issues)?.code).toBe('no-road');
    });

    it('returns null when there are only hints or nothing', () => {
        expect(blockingIssue([])).toBeNull();
        expect(blockingIssue(validateTrack(bundleWith({ centerPath: plainLoop() })))).toBeNull();
    });
});
