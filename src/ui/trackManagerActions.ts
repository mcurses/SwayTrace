/**
 * Pure helpers for the track manager's actions, kept out of the React
 * component so they can be unit-tested.
 */

/** The confirm text for deleting tracks: names the track when it is a single one. */
export function deleteConfirmMessage(displayNames: string[]): string {
    if (displayNames.length === 1) {
        return `Delete "${displayNames[0]}"? This cannot be undone.`;
    }
    return `Delete ${displayNames.length} tracks? This cannot be undone.`;
}
