import { describe, expect, it } from '@jest/globals';
import SequenceGate, { RESTART_GAP, RESTART_QUIET_MS } from '../SequenceGate';

describe('SequenceGate', () => {
  it('allows packets without a sequence', () => {
    const gate = new SequenceGate();

    expect(gate.shouldAccept('player-1', null)).toBe(true);
    expect(gate.shouldAccept('player-1', undefined)).toBe(true);
  });

  it('accepts the first zero-based sequence and tracks subsequent increments', () => {
    const gate = new SequenceGate();

    expect(gate.shouldAccept('player-1', 0)).toBe(true);
    expect(gate.shouldAccept('player-1', 1)).toBe(true);
    expect(gate.shouldAccept('player-1', 1)).toBe(false);
  });

  it('rejects out-of-order packets once a sequence is recorded', () => {
    const gate = new SequenceGate();

    expect(gate.shouldAccept('player-1', 5)).toBe(true);
    expect(gate.shouldAccept('player-1', 4)).toBe(false);
  });

  it('can reset sequence tracking per id', () => {
    const gate = new SequenceGate();

    gate.shouldAccept('player-1', 2);
    gate.reset('player-1');

    expect(gate.shouldAccept('player-1', 1)).toBe(true);
  });

  // Review 2026-11: a reconnected player gets a fresh counter from the
  // server under the same id and used to stay invisible until it overtook
  // the old one.
  describe('sender reconnects (server counter restarts at 1)', () => {
    it('accepts the restarted counter after the sender was quiet', () => {
      let now = 0;
      const gate = new SequenceGate(() => now);
      for (let seq = 1; seq <= 100; seq++) { now += 16; gate.shouldAccept('a', seq); }

      now += RESTART_QUIET_MS;
      expect(gate.shouldAccept('a', 1)).toBe(true);
      now += 16;
      expect(gate.shouldAccept('a', 2)).toBe(true);
      // ...and ordinary duplicate protection applies again right away.
      expect(gate.shouldAccept('a', 2)).toBe(false);
    });

    it('accepts a counter that fell back far, even without a quiet spell', () => {
      let now = 0;
      const gate = new SequenceGate(() => now);
      gate.shouldAccept('a', 50000);
      now += 5;
      expect(gate.shouldAccept('a', 50000 - RESTART_GAP - 1)).toBe(true);
    });

    it('still drops a slightly late frame that arrives right behind a newer one', () => {
      let now = 0;
      const gate = new SequenceGate(() => now);
      gate.shouldAccept('a', 500);
      now += 40;
      expect(gate.shouldAccept('a', 498)).toBe(false);
      expect(gate.shouldAccept('a', 501)).toBe(true);
    });

    it('does not let rejected frames keep the sender "active"', () => {
      let now = 0;
      const gate = new SequenceGate(() => now);
      gate.shouldAccept('a', 200);
      // Reconnected after 400 ms: early frames are still refused...
      now += 400;
      expect(gate.shouldAccept('a', 1)).toBe(false);
      now += 300;
      expect(gate.shouldAccept('a', 20)).toBe(false);
      // ...but the refusals do not push the quiet timer out.
      now += 300;
      expect(gate.shouldAccept('a', 40)).toBe(true);
    });
  });
});
