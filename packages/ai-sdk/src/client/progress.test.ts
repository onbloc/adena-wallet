import { describe, expect, it } from 'vitest';

import { ProgressTracker, readProgress } from './progress';

const step = { id: 'recipient', title: 'Found g1jg8...sqf5', status: 'done' };
const state = (changes: object = {}): object => ({ kind: 'progress', steps: [step], ...changes });

describe('readProgress', () => {
  it('reads the restated request and the fact of a step', () => {
    const detail = 'You sent there 6 times · last on Dec 18';
    expect(readProgress(state({ understood: 'Send 0.1 GNOT', steps: [{ ...step, detail }] })))
      .toEqual({ steps: [{ ...step, detail }], understood: 'Send 0.1 GNOT' });
  });

  it.each([
    ['two lines', 'a\nb'],
    ['a hidden character', 'a\u200bb'],
    ['a direction override', 'a\u202eb'],
    ['nothing', '   '],
    ['too long a text', 'a'.repeat(201)],
    ['no text', 5],
  ])('leaves out a field with %s and keeps the steps', (_, value) => {
    expect(readProgress(state({ understood: value, steps: [{ ...step, detail: value }] }))).toEqual({ steps: [step] });
  });

  it('limits the restated request to 160 characters', () => {
    expect(readProgress(state({ understood: 'a'.repeat(160) }))?.understood).toHaveLength(160);
    expect(readProgress(state({ understood: 'a'.repeat(161) }))?.understood).toBeUndefined();
  });

  it('keeps the restated request over a lost connection and drops it at the end', () => {
    const tracker = new ProgressTracker();
    tracker.apply(state({ understood: 'Send 0.1 GNOT' }), []);
    expect(tracker.suspend()).toBe(true);
    expect(tracker.resume()).toEqual({ steps: [step], understood: 'Send 0.1 GNOT' });
    tracker.end();
    expect(tracker.resume()).toBeNull();
  });
});
