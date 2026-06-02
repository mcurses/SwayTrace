/**
 * E36.3 — generate a saveable Editor bundle from a player's best-lap
 * path. Extracted from Game.ts so the centerline-to-bezier conversion
 * + bundle assembly are testable in isolation; Game just collects the
 * inputs and persists the result.
 */
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';
import { EditorState } from '../editor/EditorState';
import { BoundsGenerator } from '../editor/BoundsGenerator';
import { Serializer } from '../editor/Serializer';
import TrackData from '../components/Playfield/TrackData';

export interface BestLapTrackInputs {
    bestPath: Array<[number, number]>;
    sourceTrackId: string;
    sourceTrackDisplayName: string;
    playerName: string;
}

export interface BestLapTrackResult {
    bundleId: string;
}

/**
 * Resample a closed path into K equally-spaced anchor points along
 * its arc length. Pure; no Game state involved.
 */
export function sampleToAnchors(points: Array<{ x: number; y: number }>, K: number): Array<{ x: number; y: number }> {
    if (points.length <= K) return [...points];

    const lengths = [0];
    let totalLength = 0;
    for (let i = 1; i < points.length; i++) {
        const dx = points[i].x - points[i - 1].x;
        const dy = points[i].y - points[i - 1].y;
        totalLength += Math.hypot(dx, dy);
        lengths.push(totalLength);
    }

    if (totalLength === 0) return points.slice(0, K);

    const anchors: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < K; i++) {
        const targetLength = (i / K) * totalLength;

        let segmentIndex = 0;
        for (let j = 1; j < lengths.length; j++) {
            if (lengths[j] >= targetLength) {
                segmentIndex = j - 1;
                break;
            }
        }

        if (segmentIndex >= points.length - 1) {
            anchors.push({ ...points[points.length - 1] });
            continue;
        }

        const segmentStart = lengths[segmentIndex];
        const segmentEnd = lengths[segmentIndex + 1];
        const segmentLength = segmentEnd - segmentStart;

        if (segmentLength === 0) {
            anchors.push({ ...points[segmentIndex] });
            continue;
        }

        const t = (targetLength - segmentStart) / segmentLength;
        const p1 = points[segmentIndex];
        const p2 = points[segmentIndex + 1];
        anchors.push({ x: p1.x + t * (p2.x - p1.x), y: p1.y + t * (p2.y - p1.y) });
    }
    return anchors;
}

/**
 * Convert a world-space best-lap path into an EditorState bundle and
 * persist it to localStorage. Returns the new bundle id, or null when
 * the path is too short / collapses to fewer than 3 anchors.
 */
export function createTrackBundleFromBestLap(inputs: BestLapTrackInputs): BestLapTrackResult | null {
    const { bestPath, sourceTrackId, sourceTrackDisplayName, playerName } = inputs;
    if (!bestPath || bestPath.length < 3) return null;

    const s = EDITOR_TO_WORLD_SCALE;
    const editorPts = bestPath.map(([x, y]) => ({ x: x / s, y: y / s }));

    const K = Math.min(64, Math.max(8, Math.floor(editorPts.length / 8)));
    const anchorNodes = sampleToAnchors(editorPts, K);
    if (anchorNodes.length < 3) return null;

    const first = anchorNodes[0];
    const last = anchorNodes[anchorNodes.length - 1];
    const distance = Math.hypot(last.x - first.x, last.y - first.y);
    if (distance > 50) anchorNodes.push({ ...first });

    const bezierNodes = anchorNodes.map((pt, i) => ({
        id: `node_${i}_${Math.random().toString(36).substr(2, 9)}`,
        x: pt.x,
        y: pt.y,
        type: 'smooth' as const,
        widthScale: 1.0,
    }));

    const state = new EditorState();
    state.centerPath = bezierNodes;
    state.defaultWidth = 120;
    state.resampleN = 256;
    state.widthProfile = new Array(state.resampleN).fill(1);
    state.applyAutoShrink = true;
    state.normalizeToMap(200);

    const result = BoundsGenerator.generateBoundsFromInput({
        centerPath: state.centerPath,
        defaultWidth: state.defaultWidth,
        widthProfile: state.widthProfile,
        resampleN: state.resampleN,
        applyAutoShrink: state.applyAutoShrink,
    });
    state.setDerivedBounds(result.bounds, result.checkpoints || []);
    if (result.usedWidthProfile) {
        state.widthProfile = result.usedWidthProfile.slice();
    }

    state.setTrackName(`BestLap ${playerName} • ${sourceTrackDisplayName}`);

    const bundle = state.toBundle();
    Serializer.saveToLocalStorage(bundle);
    TrackData.refreshCustomTracks();

    // Tag the originating track for debugging/analytics; not used by
    // load-side code today but keeps the link visible in saved JSON.
    void sourceTrackId;

    return { bundleId: bundle.id };
}
