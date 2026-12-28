import { describe, expect, it } from 'vitest';

import { artifact, identity, toolMessage } from '../testing/fixtures';
import { readProposal } from './read-proposal';

const action = (title: string): object =>
  ({ kind: 'token_price', icon: 'chart', title, reason: 'why', prompt: `${title}, please` });

const read = (next_actions?: unknown): { request: unknown; display: unknown } => {
  const reading = readProposal({ ...toolMessage, artifact: { ...artifact, next_actions } }, identity);
  if (reading?.status !== 'valid') throw new Error('not valid');
  return reading;
};

describe('next actions', () => {
  it('are read for display and never join what is signed', () => {
    const { request, display } = read([action('A'), action('B')]);
    expect(display).toEqual({ nextActions: [action('A'), action('B')] });
    expect(request).toEqual(read().request);
  });

  it('leave out what cannot be shown or sent, and stop at two', () => {
    const items = [{ ...action('A'), prompt: ' ' }, null, action('B'), action('C'), action('D')];
    expect(read(items).display).toEqual({ nextActions: [action('B'), action('C')] });
  });

  it.each([['none', undefined], ['no list', { 0: action('A') }], ['an empty list', []], ['only invalid ones', ['A']]])(
    'are absent with %s', (_, items) => {
      expect(read(items).display).toEqual({});
    });
});
