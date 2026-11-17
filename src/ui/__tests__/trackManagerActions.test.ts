import { describe, it, expect } from '@jest/globals';
import { deleteConfirmMessage } from '../trackManagerActions';

describe('deleteConfirmMessage', () => {
    it('names the track when exactly one is deleted', () => {
        expect(deleteConfirmMessage(['Snakes'])).toBe('Delete "Snakes"? This cannot be undone.');
    });

    it('gives the count for several tracks', () => {
        expect(deleteConfirmMessage(['A', 'B', 'C'])).toBe('Delete 3 tracks? This cannot be undone.');
    });
});
