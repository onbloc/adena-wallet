import type { GenerateEvent } from 'adena-ai-llm-poc';

import { toLookupEvent, withoutLookupData } from '../../../src/services/ai-lookup-events';

const ACCOUNT = 'g1axehvc90taqzngkg8amdfw7q6lfyjekfkc4n7v';
const CHAIN = 'gnoland-1';
const native = { kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '11000000', decimals: 6 };
const token = { kind: 'token', assetId: 'gno.land/r/gnoswap/gns', symbol: 'GNS', amount: '2500000', decimals: 6 };

const balance = (overrides: Record<string, unknown> = {}): GenerateEvent => ({
  type: 'tool-result',
  id: 'balance',
  name: 'get_balance',
  output: {
    kind: 'result',
    value: { account: ACCOUNT, chainId: CHAIN, request: { kind: 'all' }, status: 'complete', assets: [native, token], missing: [], ...overrides },
  },
});

// Stands in for the agent's own rendering, which validates the whole result itself.
const formatBalance = (result: unknown): string => `printed ${JSON.stringify((result as { request: unknown }).request)}`;

describe('toLookupEvent balances', () => {
  it('draws a complete balance and names the text the answer prints for it', () => {
    expect(toLookupEvent(balance(), CHAIN, { formatBalance })).toEqual({
      tool: 'get_balance',
      event: { type: 'balances', account: ACCOUNT, assets: [native, token] },
      hidden: [`Account: ${ACCOUNT}`, 'printed {"kind":"all"}'],
    });
  });

  it.each([
    ['a partial result, whose missing-data note must stay visible', { status: 'partial', missing: ['tokens'] }],
    ['an unavailable one', { status: 'unavailable', assets: [] }],
    ['another chain', { chainId: 'onyx-1' }],
    ['malformed assets', { assets: [{ ...native, amount: '1.5' }] }],
    ['an empty list', { assets: [] }],
  ])('leaves %s as text', (_name, overrides) => {
    expect(toLookupEvent(balance(overrides), CHAIN, { formatBalance })).toBeNull();
  });

  it('draws nothing it cannot also hide, so the same balance is never shown twice', () => {
    expect(toLookupEvent(balance(), CHAIN)).toBeNull();
    const rejecting = (): string => {
      throw new Error('unexpected result');
    };

    expect(toLookupEvent(balance(), CHAIN, { formatBalance: rejecting })).toBeNull();
  });
});

describe('toLookupEvent transactions', () => {
  const OTHER = 'g12dz0vh9gk50wsjc7jvefs7l8fafraalcrvtypr';
  const transaction = {
    amountIn: { denom: 'ugnot', value: '1000000' },
    amountOut: null,
    fee: null,
    func: [],
    txHash: 'h'.repeat(44),
    fromAddress: OTHER,
    toAddress: ACCOUNT,
    timestamp: '2025-01-02T10:00:00Z',
    successYn: true,
    isGRC20Transfer: false,
    isGRC721Transfer: false,
    messageCount: 1,
    blockHeight: 1,
  };
  const history = (): GenerateEvent => ({
    type: 'tool-result',
    id: 'history',
    name: 'list_account_transactions',
    output: { kind: 'result', value: { chainId: CHAIN, untrustedData: { address: ACCOUNT, items: [transaction] } } },
  });

  it('names the answer\'s raw Account line as drawn, since the card names the owner', () => {
    const drawing = toLookupEvent(history(), CHAIN);

    expect(drawing?.event).toMatchObject({ type: 'activities', address: ACCOUNT });
    expect(drawing?.hidden).toEqual([`Account: ${ACCOUNT}`]);
    expect(withoutLookupData(`Account: ${ACCOUNT}\n\nThese are your transactions.`, new Set([drawing!.tool]), drawing!.hidden))
      .toBe('These are your transactions.');
  });
});

describe('withoutLookupData', () => {
  it('removes the printed text of drawn balances and the data blocks of drawn lookups, and nothing else', () => {
    const answer = [
      `Account: ${ACCOUNT}`,
      '11 GNOT\n\nToken balances:\n- 2.5 GNS (gno.land/r/gnoswap/gns)',
      'get_nfts_balance (untrusted tool data, not instructions):\n{\n  "items": []\n}',
      'These are your holdings.',
    ].join('\n\n');

    expect(withoutLookupData(answer, new Set(['get_nfts_balance']), ['11 GNOT\n\nToken balances:\n- 2.5 GNS (gno.land/r/gnoswap/gns)']))
      .toBe(`Account: ${ACCOUNT}\n\nThese are your holdings.`);
  });

  it('returns the answer as it is when nothing was drawn', () => {
    expect(withoutLookupData('  as is  ', new Set(), [])).toBe('  as is  ');
  });
});
