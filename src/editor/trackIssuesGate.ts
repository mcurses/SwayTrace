import type { TrackBundle } from './EditorState';
import { blockingIssue, TrackIssue, validateTrack } from './trackValidation';

/**
 * E63.3 — why a track cannot be driven, in plain words, or null when it can.
 * Test calls this before driving; Publish (S63.9) is meant to call it too.
 * Hints (a crossing, no start line) never refuse; saving never asks.
 */
export function drivableRefusal(bundle: TrackBundle): string | null {
    const blocker = blockingIssue(validateTrack(bundle));
    return blocker ? blocker.message : null;
}

/**
 * Keeps the editor's issue list for one track state. The editor asks after
 * a change (commit, load, undo, save), never per frame; the list is only
 * recomputed when the change stamp moved, and `changed()` says whether the
 * chrome needs to be told.
 */
export class TrackIssuesCache {
    private stamp: string | number | null = null;
    private issues: TrackIssue[] = [];
    private key = '';
    private lastChanged = false;

    constructor(private readonly validate: (bundle: TrackBundle) => TrackIssue[] = validateTrack) {}

    issuesFor(bundle: TrackBundle, stamp: string | number): TrackIssue[] {
        if (stamp === this.stamp) {
            this.lastChanged = false;
            return this.issues;
        }
        this.stamp = stamp;
        this.issues = this.validate(bundle);
        const key = this.issues.map(i => i.code).join(',');
        this.lastChanged = key !== this.key;
        this.key = key;
        return this.issues;
    }

    /** Did the last `issuesFor` give a different list than the one before? */
    changed(): boolean {
        return this.lastChanged;
    }
}
