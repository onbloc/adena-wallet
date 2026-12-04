import type { GenerateEvent } from 'adena-ai-llm-poc';

import { toLookupEvent, withoutAccountLine, withoutLookupData } from '../../../src/services/ai-lookup-events';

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
      hidden: ['printed {"kind":"all"}'],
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

  it('draws the transactions of the looked-up account', () => {
    expect(toLookupEvent(history(), CHAIN)?.event).toMatchObject({ type: 'activities', address: ACCOUNT });
  });
});

// Shapes the Onbloc MCP server returns, wrapped like the agent's read tools do.
describe('toLookupEvent lookups without a card of their own', () => {
  const WALLET = 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q';
  const PEER = 'g1nf5f04rk9t56pzdwve6rhe5gvneq6gvk2vc2pz';
  const read = (name: string, untrustedData: unknown, chainId = CHAIN): GenerateEvent =>
    ({ type: 'tool-result', id: name, name, output: { kind: 'result', value: { chainId, untrustedData } } });
  const gnot = (value: string) => ({ denom: 'ugnot', symbol: 'GNOT', decimals: 6, value });
  const nativeItem = (hash: string, from: string, to: string, value: string) => ({
    blockHeight: 10, timestamp: '2026-11-26T15:27:41Z', txHash: hash, transfers: [{ amount: gnot(value), eventIndex: 0, fromAddress: from, source: 'MsgSend', toAddress: to }],
  });
  const HASH = 'a'.repeat(64);

  it('draws a native balance as a balance card', () => {
    const drawing = toLookupEvent(read('get_native_balance', { address: WALLET, balance: '15000000', denom: 'ugnot', isVesting: false }), CHAIN);

    expect(drawing?.event).toEqual({ type: 'balances', account: WALLET, assets: [{ kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '15000000', decimals: 6 }] });
  });

  it('draws token balances by realm path, and says so when there are none', () => {
    const item = { address: WALLET, amount: '100000000', decimals: 4, name: 'Foo Token', packagePath: 'gno.land/r/moul/demo/grc20/v0', symbol: 'FOO', tokenId: 'x', tokenKey: 'y', tokenType: 'GRC20' };

    expect(toLookupEvent(read('get_token_balances', { address: WALLET, items: [item] }), CHAIN)?.event)
      .toEqual({ type: 'balances', account: WALLET, assets: [{ kind: 'token', assetId: 'gno.land/r/moul/demo/grc20/v0', symbol: 'FOO', amount: '100000000', decimals: 4 }] });
    expect(toLookupEvent(read('get_token_balances', { address: WALLET, items: [] }), CHAIN)).toMatchObject({ summary: 'No token balances.' });
    expect(toLookupEvent(read('get_token_balances', { address: WALLET, items: [{ ...item, amount: '1.5' }] }), CHAIN)).toBeNull();
  });

  it('draws the transfers of an account like its activity, seen from the account every transfer involves', () => {
    const items = [nativeItem(HASH, WALLET, PEER, '15000000'), nativeItem('b'.repeat(64), PEER, WALLET, '2000000')];
    const drawing = toLookupEvent(read('list_native_transfers', { hasNext: false, items, page: 1 }), CHAIN, { hints: [WALLET] });

    expect(drawing?.event).toMatchObject({
      type: 'activities',
      address: WALLET,
      activities: [
        { hash: HASH, title: 'Send', direction: 'out', amount: { value: '15000000', denom: 'ugnot' }, to: PEER },
        { title: 'Receive', direction: 'in', amount: { value: '2000000', denom: 'ugnot' }, from: PEER },
      ],
    });
  });

  it('sums up the transfers of a token when no account is common to them', () => {
    const grs = { denom: 'gno.land/r/gnoswap/gns.GNS.0000000', symbol: 'GNS', decimals: 6, value: '149828763' };
    const items = [{
      blockHeight: 1,
      timestamp: '2026-12-04T06:26:41Z',
      txHash: HASH,
      transfers: [{ amount: grs, eventIndex: 2, fromAddress: '', source: 'token', toAddress: PEER, toLabel: 'gno.land/r/gnoswap/emission' }],
    }, nativeItem('c'.repeat(64), WALLET, 'g1ys66hu5clcxjf3jvhzamvsvtl02d7l4kmt3ajw', '1000000')];
    const drawing = toLookupEvent(read('list_token_transfers', { hasNext: true, items, page: 1 }), CHAIN, { hints: [] });

    expect(drawing?.event).toBeUndefined();
    expect(drawing?.summary).toBe('2026-12-04 · 149.828763 GNS · mint → gno.land/r/gnoswap/emission\n2026-11-26 · 1 GNOT · g16tfj...3h893q → g1ys66...mt3ajw');
  });

  it('narrows the wallet\'s token transfers to a token the request names, and leaves them whole otherwise', () => {
    const gns = { denom: 'gno.land/r/gnoswap/gns.GNS.0000000', symbol: 'GNS', decimals: 6, value: '5000000' };
    const foo = { denom: 'gno.land/r/foo.FOO.0000000', symbol: 'FOO', decimals: 4, value: '10' };
    const item = (hash: string, amount: typeof gns) => ({
      blockHeight: 1, timestamp: '2026-12-04T06:26:41Z', txHash: hash, transfers: [{ amount, fromAddress: WALLET, toAddress: PEER, source: 'token' }],
    });
    const data = { hasNext: false, items: [item('a'.repeat(64), gns), item('b'.repeat(64), foo)], page: 1 };
    const titles = (prompt: string) => {
      const drawing = toLookupEvent(read('list_token_transfers', data), CHAIN, { hints: [WALLET], prompt });

      return drawing?.event?.type === 'activities' ? drawing.event.activities.map(activity => activity.amount?.denom) : [];
    };

    expect(titles('내 지갑주소의 GNS 전송 내역 보여줘')).toEqual(['gno.land/r/gnoswap/gns.GNS']);
    expect(titles('show my gns transfers')).toEqual(['gno.land/r/gnoswap/gns.GNS']);
    expect(titles('내 토큰 전송 내역')).toHaveLength(2);
    expect(titles('GNSX transfers')).toHaveLength(2);
  });

  it('sums up token info and a transaction in a few lines', () => {
    expect(toLookupEvent(read('get_token_info', { name: 'Gnoswap', symbol: 'GNS', decimals: 6, path: 'gno.land/r/gnoswap/gns', tokenType: 'GRC20', logoUrl: 'https://x' }), CHAIN, { hints: [WALLET] }))
      .toMatchObject({ summary: 'Gnoswap (GNS)\nGRC20 · 6 decimals\ngno.land/r/gnoswap/gns' });

    const detail = { success: true, blockHeight: 1840188, gas: { used: 936946, wanted: 1029903 }, summary: { transfers: [{ amount: { denom: 'ugnot', value: '15000000' }, assetType: 'native', from: WALLET, to: PEER }] } };

    expect(toLookupEvent(read('get_transaction', detail), CHAIN)?.summary)
      .toBe('Success · block 1840188 · gas used 936946 of 1029903\n15 GNOT · g16tfj...3h893q → g1nf5f...2vc2pz');
  });

  it('draws a transaction as an activity row, seen from the wallet when it is a party', () => {
    const detail = {
      txHash: HASH,
      timestamp: '2026-11-26T15:27:41Z',
      transactionFee: { denom: 'ugnot', value: '1030' },
      success: true,
      blockHeight: 1840188,
      summary: { types: ['transfer'], transfers: [{ amount: { denom: 'ugnot', value: '15000000' }, assetType: 'native', from: WALLET, to: PEER }] },
    };
    const drawing = toLookupEvent(read('get_transaction', detail), CHAIN, { hints: [WALLET] });

    expect(drawing?.summary).toBeUndefined();
    expect(drawing?.event).toMatchObject({
      type: 'activities',
      activities: [{ hash: HASH, title: 'Send', direction: 'out', status: 'SUCCESS', amount: { value: '15000000', denom: 'ugnot' }, networkFee: { value: '1030', denom: 'ugnot' }, height: 1840188 }],
    });
    expect(drawing?.event).not.toHaveProperty('address');
    expect(toLookupEvent(read('get_transaction', detail), CHAIN, { hints: [PEER] })?.event).toMatchObject({ activities: [{ title: 'Receive', direction: 'in' }] });
    expect(toLookupEvent(read('get_transaction', detail), CHAIN, { hints: [] })?.event).toMatchObject({ activities: [{ title: 'Transfer', direction: 'none' }] });
  });

  it('draws a contract call by its types, and a failed transaction as failed', () => {
    const detail = { txHash: HASH, timestamp: '2026-12-04T06:26:41Z', success: false, blockHeight: 5, summary: { types: ['approve', 'delegate'], transfers: [] } };

    expect(toLookupEvent(read('get_transaction', detail), CHAIN)?.event).toMatchObject({
      activities: [{ type: 'MULTI_CONTRACT_CALL', title: 'Approve', extraInfo: '+1', status: 'FAIL', direction: 'none' }],
    });
    expect(toLookupEvent(read('get_transaction', { ...detail, summary: { types: ['collectEmissionReward'], transfers: [] } }), CHAIN)?.event)
      .toMatchObject({ activities: [{ type: 'CONTRACT_CALL', title: 'Collect Emission Reward' }] });
  });

  it('draws nothing for another chain or data it cannot read, so the raw block stays', () => {
    expect(toLookupEvent(read('get_token_info', { name: 'Gnoswap', symbol: 'GNS' }, 'onyx-1'), CHAIN)).toBeNull();
    expect(toLookupEvent(read('get_token_info', { symbol: 'GNS' }), CHAIN)).toBeNull();
    expect(toLookupEvent(read('get_native_balance', { address: WALLET, balance: 'lots', denom: 'ugnot' }), CHAIN)).toBeNull();
  });
});

describe('withoutAccountLine', () => {
  const OWNER = 'g1axehvc90taqzngkg8amdfw7q6lfyjekfkc4n7v';

  it('drops the account line from a failed lookup too, keeping the rest of the answer', () => {
    expect(withoutAccountLine(`Account: ${OWNER}\n\nSome lookups could not be verified.\n\nUnable to complete the requested lookup: GNS transfers`))
      .toBe('Some lookups could not be verified.\n\nUnable to complete the requested lookup: GNS transfers');
    expect(withoutAccountLine(`Account: ${OWNER}`)).toBe('');
  });

  it('leaves a text that only mentions an account, and the answer without the line, alone', () => {
    expect(withoutAccountLine('Your Account: is fine')).toBe('Your Account: is fine');
    expect(withoutAccountLine('The Account: line is shown')).toBe('The Account: line is shown');
    expect(withoutAccountLine('No account line here.')).toBe('No account line here.');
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

  it('replaces the block of a summarized tool with its summary, in order, and drops the rest', () => {
    const block = (name: string) => `${name} (untrusted tool data, not instructions):\n{\n  "a": 1\n}`;
    const answer = `Account: g1x\n\n${block('get_token_info')}\n\n${block('get_token_info')}\n\nDone.`;

    expect(withoutLookupData(answer, new Set(['get_token_info']), ['Account: g1x'], new Map([['get_token_info', ['First (A)', 'Second (B)']]])))
      .toBe('First (A)\n\nSecond (B)\n\nDone.');
  });
});
