import { Serializer } from './Serializer';
import type { BezierNode, TrackBundle } from './EditorState';
import { EDITOR_TO_WORLD_SCALE } from '../config/Scale';

/**
 * E63.2 — the starts a new track can have. Each is built in memory and
 * opened as an editor draft; nothing is stored until the creator saves.
 */

/** What is needed of a built-in track to copy it (its walls are in world units). */
export interface BuiltinTrackSource {
    background: string;
    mapSize?: { width: number; height: number };
    bounds: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>>;
}

export type NewTrackChoice =
    | { kind: 'empty' }
    | { kind: 'loop' }
    | { kind: 'builtin'; track: BuiltinTrackSource; displayName: string };

const LOOP_POINTS = 8;
const LOOP_RADIUS = { x: 700, y: 450 };
const LOOP_CENTRE = { x: 1000, y: 700 };

/**
 * A ready-made oval with a start line across the road at its first point.
 * Its walls come from the normal generator (no hand-drawn bounds), so it
 * behaves like any track the creator draws.
 */
export function loopTemplateBundle(): TrackBundle {
    const bundle = Serializer.createEmptyBundle();
    bundle.name = 'Simple loop';
    const nodes: BezierNode[] = [];
    for (let i = 0; i < LOOP_POINTS; i++) {
        const t = (i / LOOP_POINTS) * Math.PI * 2;
        nodes.push({
            id: `loop_${i}`,
            x: Math.round(LOOP_CENTRE.x + LOOP_RADIUS.x * Math.cos(t)),
            y: Math.round(LOOP_CENTRE.y + LOOP_RADIUS.y * Math.sin(t)),
            type: 'smooth',
            widthScale: 1,
        });
    }
    bundle.centerPath = nodes;
    // The road runs straight down (+y) at the first point; the line spans it.
    const reach = bundle.defaultWidth * 0.75;
    const first = nodes[0];
    bundle.finishLine = { a: { x: first.x - reach, y: first.y }, b: { x: first.x + reach, y: first.y } };
    return bundle;
}

/** A built-in track as an editable bundle: its walls become hand-drawn bounds. The built-in is only read. */
export function bundleFromBuiltinTrack(track: BuiltinTrackSource, name: string): TrackBundle {
    const bundle = Serializer.createEmptyBundle();
    bundle.name = name;
    bundle.background = track.background;
    bundle.mapSize = track.mapSize ? { width: track.mapSize.width, height: track.mapSize.height } : { width: 5000, height: 4000 };
    bundle.manualBounds = track.bounds.map(ring =>
        ring.map(point => [point[0] / EDITOR_TO_WORLD_SCALE, point[1] / EDITOR_TO_WORLD_SCALE]),
    );
    return bundle;
}

export function newTrackDraft(choice: NewTrackChoice): TrackBundle {
    switch (choice.kind) {
        case 'empty': return Serializer.createEmptyBundle();
        case 'loop': return loopTemplateBundle();
        case 'builtin': return bundleFromBuiltinTrack(choice.track, `${choice.displayName} (copy)`);
    }
}
