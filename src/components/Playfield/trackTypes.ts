/**
 * Shared Track-related types extracted in E34 to avoid circular
 * imports between Track.ts and its split modules.
 */

/** Closed boundary rings in world units. Inner rings = holes. */
export type TrackBakeBoundaries = readonly (readonly (readonly number[])[])[];
