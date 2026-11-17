import { EditorPath } from './EditorPath';
import type { TrackBundle } from './EditorState';

export type TrackIssueCode = 'no-road' | 'self-crossing' | 'no-start-line';

export interface TrackIssue {
    code: TrackIssueCode;
    severity: 'blocker' | 'hint';
    message: string;
}

const MIN_ROAD_POINTS = 3;
const MIN_SAMPLES = 64;
const DEFAULT_SAMPLES = 256;

interface Point { x: number; y: number }

function hasUsableManualBounds(bundle: TrackBundle): boolean {
    return (bundle.manualBounds ?? []).some(ring => ring.length >= 3);
}

/**
 * Sample layers the same way LayerChunker does: a sample belongs to the last
 * road point whose arc-length fraction is at or before the sample's own
 * fraction. Samples carry no layer of their own; it comes from that owning
 * point (missing layer = ground, 0).
 */
function sampleLayers(bundle: TrackBundle, sFracs: number[]): number[] {
    const nodes = bundle.centerPath;
    const fracs = new EditorPath();
    fracs.setNodes(nodes);
    const nodeFracs = fracs.getNodeArcLengthFractions();
    return sFracs.map(sFrac => {
        for (let i = nodes.length - 1; i >= 0; i--) {
            if (nodeFracs[i] <= sFrac) return nodes[i].layer ?? 0;
        }
        return nodes[0].layer ?? 0;
    });
}

function cross(o: Point, a: Point, b: Point): number {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsIntersect(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
    const d1 = cross(p3, p4, p1);
    const d2 = cross(p3, p4, p2);
    const d3 = cross(p1, p2, p3);
    const d4 = cross(p1, p2, p4);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
        && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function crossesItselfOnOneLayer(bundle: TrackBundle): boolean {
    const path = new EditorPath();
    path.setNodes(bundle.centerPath);
    const count = bundle.resampleN >= MIN_SAMPLES ? bundle.resampleN : DEFAULT_SAMPLES;
    const samples = path.resampleWithParams(count);
    const n = samples.length;
    if (n < 4) return false;
    const layers = sampleLayers(bundle, samples.map(s => s.sFrac));

    // Segment i joins sample i and sample i+1; the last one closes the loop.
    // A segment that changes layer midway is a ramp and is skipped.
    const segmentLayer = (i: number): number | null => {
        const a = layers[i];
        return a === layers[(i + 1) % n] ? a : null;
    };

    for (let i = 0; i < n; i++) {
        const layerI = segmentLayer(i);
        if (layerI === null) continue;
        for (let j = i + 2; j < n; j++) {
            if (i === 0 && j === n - 1) continue; // neighbours across the closing join
            if (segmentLayer(j) !== layerI) continue;
            if (segmentsIntersect(samples[i], samples[(i + 1) % n], samples[j], samples[(j + 1) % n])) {
                return true;
            }
        }
    }
    return false;
}

/** Says in plain words what is wrong with a track being edited. Blockers come first. */
export function validateTrack(bundle: TrackBundle): TrackIssue[] {
    const blockers: TrackIssue[] = [];
    const hints: TrackIssue[] = [];
    const hasRoad = bundle.centerPath.length >= MIN_ROAD_POINTS;

    if (!hasRoad && !hasUsableManualBounds(bundle)) {
        blockers.push({
            code: 'no-road',
            severity: 'blocker',
            message: 'There is no road yet. Place at least three points to make a loop.',
        });
    }

    if (hasRoad && crossesItselfOnOneLayer(bundle)) {
        hints.push({
            code: 'self-crossing',
            severity: 'hint',
            message: 'The road crosses itself. Make one of the two pieces a bridge, or move it.',
        });
    }

    if (!bundle.finishLine) {
        hints.push({
            code: 'no-start-line',
            severity: 'hint',
            message: 'No start line placed. Cars will start at the first point of the road.',
        });
    }

    return [...blockers, ...hints];
}

/** The first blocking issue, or null when the track may be played. */
export function blockingIssue(issues: TrackIssue[]): TrackIssue | null {
    return issues.find(i => i.severity === 'blocker') ?? null;
}
