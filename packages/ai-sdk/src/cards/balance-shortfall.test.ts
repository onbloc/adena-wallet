import { describe, expect, it } from 'vitest';

import { OTHER, OWNER, toolMessage } from '../testing/fixtures';
import { ANSWER_CARD_KINDS, readAnswerCard } from './registry';

const card = {
  kind: 'balance_shortfall',
  chain_id: 'onyx-1',
  account: OWNER,
  recipient: OTHER,
  asset: { path: 'ugnot', symbol: 'GNOT', decimals: 6 },
  required: '500000000',
  available: '304000000',
  shortfall: '196000000',
  reason: 'amount',
};
const read = (changes: object = {}): unknown =>
  readAnswerCard({ ...toolMessage, artifact: { ...card, ...changes } }, { chainId: 'onyx-1', owner: OWNER });

describe('balance_shortfall', () => {
  it('is declared to the service and read', () => {
    expect(ANSWER_CARD_KINDS).toContain('balance_shortfall');
    expect(read()).toEqual({
      kind: 'balance_shortfall',
      recipient: OTHER,
      asset: card.asset,
      required: card.required,
      available: card.available,
      shortfall: card.shortfall,
      reason: 'amount',
    });
  });

  it('reads a balance that leaves nothing for the fee', () => {
    expect(read({ reason: 'fee', available: card.required, shortfall: '0' })).toMatchObject({ reason: 'fee' });
  });

  it.each([null, 'g1short', undefined])('keeps a card without a usable recipient %s', (recipient) => {
    expect(read({ recipient })).toMatchObject({ recipient: null });
  });

  it.each([
    ['another account', { account: OTHER }],
    ['another chain', { chain_id: 'gnoland-1' }],
    ['a sum that does not add up', { shortfall: '1' }],
    ['nothing missing', { available: card.required, shortfall: '0' }],
    ['a fee reason with a missing amount', { reason: 'fee', shortfall: '0' }],
    ['a fee reason with a shortfall', { reason: 'fee', available: card.required }],
    ['an unknown reason', { reason: 'gas' }],
    ['a signed amount', { required: '-1' }],
    ['wrong decimals for GNOT', { asset: { ...card.asset, decimals: 8 } }],
    ['a symbol with a hidden character', { asset: { ...card.asset, symbol: 'GN\u200bOT' } }],
  ])('reads no card with %s', (_, changes) => {
    expect(read(changes)).toBeNull();
  });
});
