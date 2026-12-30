import { describe, expect, it } from 'vitest';

import { identity, OTHER, OWNER, toolMessage } from '../testing/fixtures';
import { ANSWER_CARD_KINDS, readAnswerCard } from './registry';

const artifact = { kind: 'verification_stopped', chain_id: 'onyx-1', account: OWNER, reason: 'timeout', transfer: true };
const read = (changes: object = {}): unknown =>
  readAnswerCard({ ...toolMessage, artifact: { ...artifact, ...changes } }, identity);

describe('verification_stopped', () => {
  it.each(['timeout', 'upstream_error', 'stale'])('is declared and read with the reason %s', (reason) => {
    expect(ANSWER_CARD_KINDS).toContain('verification_stopped');
    expect(read({ reason })).toStrictEqual({ kind: 'verification_stopped', reason, transfer: true });
  });

  it.each([undefined, 'later_reason', 7])('keeps the card without the reason %s', (reason) => {
    expect(read({ reason })).toStrictEqual({ kind: 'verification_stopped', reason: null, transfer: true });
  });

  it.each([undefined, false, 'true', 1])('is no transfer when it says %s', (transfer) => {
    expect(read({ transfer })).toStrictEqual({ kind: 'verification_stopped', reason: 'timeout', transfer: false });
  });

  it('is left out for another account or chain', () => {
    expect(read({ account: OTHER })).toBeNull();
    expect(read({ chain_id: 'gnoland-1' })).toBeNull();
  });
});
