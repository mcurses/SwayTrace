/**
 * Street-lamp placement state — extracted from Track in E34.3.
 *
 * Owns the placed `StreetLamp[]` array, the spacing constant, and
 * the rebuild method. Track keeps the centerline data (samples,
 * widths, annotations, checkpoints) and calls `rebuild` whenever
 * any of them change.
 */
import { Checkpoint } from '../../race/CheckpointGenerator';
import { placeLampsAlongCenterline, StreetLamp } from '../../decor/streetLamps';

export interface LampRebuildInput {
    samples: { x: number; y: number }[];
    widthSeries: number[];
    halfWidth: number;
    annotations: { layer: number }[];
    checkpoints: Checkpoint[];
}

export class TrackStreetLamps {
    // P078 — spacing was 240 (too dense, the road looked over-lit at
    // night). Bumped to 1200 per user — 5× sparser, each lamp now owns
    // its own pool of light.
    private static readonly SPACING = 1200;

    private lamps: StreetLamp[] = [];

    rebuild(input: LampRebuildInput): void {
        if (input.samples.length < 2) {
            this.lamps = [];
            return;
        }
        this.lamps = placeLampsAlongCenterline(
            {
                samples: input.samples,
                widthSeries: input.widthSeries,
                halfWidth: input.halfWidth,
                annotations: input.annotations,
                checkpoints: input.checkpoints,
            },
            { spacing: TrackStreetLamps.SPACING },
        );
    }

    getLamps(): readonly StreetLamp[] {
        return this.lamps;
    }
}
