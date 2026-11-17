import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { goalPrompt, lapResult, formatLapTime } from '../soloGoal';
import LapGoal from '../components/LapGoal';

const noEvents = { on: () => () => undefined };

describe('goalPrompt — what to do before the first lap', () => {
    it('asks for the start line while no lap is running and none was driven', () => {
        expect(goalPrompt({ best: null, last: null, current: null })).toMatch(/start line/i);
    });

    it('asks to finish the lap once one is running', () => {
        expect(goalPrompt({ best: null, last: null, current: 4200 })).toMatch(/lap/i);
        expect(goalPrompt({ best: null, last: null, current: 4200 }))
            .not.toBe(goalPrompt({ best: null, last: null, current: null }));
    });

    it('says nothing once a lap time exists', () => {
        expect(goalPrompt({ best: 61000, last: null, current: null })).toBeNull();
        expect(goalPrompt({ best: 61000, last: 61000, current: 100 })).toBeNull();
    });
});

describe('lapResult — what a finished lap shows', () => {
    it('a first lap is a best lap without a difference', () => {
        expect(lapResult({ lapMs: 61234, prevBestMs: null })).toEqual({
            time: '1:01.234', delta: null, isBest: true, headline: 'First lap time',
        });
    });

    it('a faster lap is a new best with a negative difference', () => {
        const r = lapResult({ lapMs: 60000, prevBestMs: 61500 });
        expect(r.isBest).toBe(true);
        expect(r.delta).toBe('-1.500');
        expect(r.headline).toBe('New best lap');
    });

    it('a slower lap shows how far off the best it was', () => {
        const r = lapResult({ lapMs: 62250, prevBestMs: 61500 });
        expect(r.isBest).toBe(false);
        expect(r.delta).toBe('+0.750');
        expect(r.headline).toBe('Lap');
    });

    it('formats lap times as m:ss.mmm', () => {
        expect(formatLapTime(5007)).toBe('0:05.007');
    });
});

describe('LapGoal', () => {
    it('shows the prompt before the first lap', () => {
        const html = renderToStaticMarkup(
            <LapGoal events={noEvents} lap={{ best: null, last: null, current: null }} />);
        expect(html).toContain('data-testid="lap-goal-prompt"');
        expect(html).toMatch(/start line/i);
    });

    it('shows nothing when a best lap exists and no lap just finished', () => {
        const html = renderToStaticMarkup(
            <LapGoal events={noEvents} lap={{ best: 61000, last: null, current: 10 }} />);
        expect(html).toBe('');
    });

    it('shows the result of a lap that just finished, marked as a best lap', () => {
        const html = renderToStaticMarkup(
            <LapGoal events={noEvents} lap={{ best: 60000, last: 60000, current: 10 }}
                initialResult={{ lapMs: 60000, prevBestMs: 61500 }} />);
        expect(html).toContain('data-testid="lap-result"');
        expect(html).toContain('data-best="true"');
        expect(html).toContain('1:00.000');
        expect(html).toContain('-1.500');
        expect(html).toContain('New best lap');
    });

    it('stays out of the way during a room race', () => {
        const html = renderToStaticMarkup(
            <LapGoal events={noEvents} lap={{ best: null, last: null, current: null }} racing />);
        expect(html).toBe('');
    });
});
