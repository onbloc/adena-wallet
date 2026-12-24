import { TransactionHistoryItem } from '../response/transaction-history-response';
import { normalizeTokenDenom, TransactionHistoryMapper } from './transaction-history-mapper';

const baseItem = (overrides: Partial<TransactionHistoryItem> = {}): TransactionHistoryItem => ({
  amountIn: { denom: 'ugnot', value: '0' },
  amountOut: { denom: 'ugnot', value: '1000000' },
  blockHeight: 100,
  fee: { denom: 'ugnot', value: '1' },
  func: [{ funcType: 'Transfer', messageType: '/bank.MsgSend', pkgPath: '' }],
  isGRC20Transfer: false,
  isGRC721Transfer: false,
  messageCount: 1,
  successYn: true,
  timestamp: '2026-07-09T00:00:00Z',
  fromAddress: 'g1master',
  toAddress: 'g1recipient',
  txHash: 'HASH',
  ...overrides,
});

const mapWith = (
  item: TransactionHistoryItem,
  accountAddress: string,
): ReturnType<typeof TransactionHistoryMapper.fromResponse>['transactions'][number] =>
  TransactionHistoryMapper.fromResponse(
    { page: { cursor: '', hasNext: false }, items: [item] },
    accountAddress,
  ).transactions[0];

const mapOne = (
  item: TransactionHistoryItem,
): ReturnType<typeof TransactionHistoryMapper.fromResponse>['transactions'][number] =>
  mapWith(item, 'g1master');

describe('TransactionHistoryMapper session attribution', () => {
  // The rows must come from the transaction, not the current account, so a
  // session-signed tx keeps its master/session pair in the master's history.
  it('carries callerAddress and sessionAddress through the mapper', () => {
    const mapped = mapOne(baseItem({ callerAddress: 'g1master', sessionAddress: 'g1session' }));

    expect(mapped.callerAddress).toBe('g1master');
    expect(mapped.sessionAddress).toBe('g1session');
  });

  it('leaves sessionAddress empty for a master-key signature', () => {
    const mapped = mapOne(baseItem({ callerAddress: 'g1master', sessionAddress: '' }));

    expect(mapped.callerAddress).toBe('g1master');
    expect(mapped.sessionAddress).toBe('');
  });

  it('defaults both to empty strings when the backend omits them', () => {
    const mapped = mapOne(baseItem());

    expect(mapped.callerAddress).toBe('');
    expect(mapped.sessionAddress).toBe('');
  });
});

describe('TransactionHistoryMapper transfer counterparty (To/From)', () => {
  // Direction is decided relative to the queried account: to === account means a
  // Receive (show the sender), otherwise a Send (show the recipient).
  const transferItem = { fromAddress: 'g1sender', toAddress: 'g1recipient' };

  it('shows the recipient (To) for a sent bank.MsgSend', () => {
    const mapped = mapWith(baseItem(transferItem), 'g1sender');

    expect(mapped.typeName).toBe('Send');
    expect(mapped.description).toBe('To: g1recipient');
  });

  it('shows the sender (From) for a received bank.MsgSend', () => {
    const mapped = mapWith(baseItem(transferItem), 'g1recipient');

    expect(mapped.typeName).toBe('Receive');
    expect(mapped.description).toBe('From: g1sender');
  });

  it('shows the recipient (To) for a sent GRC20 transfer', () => {
    const mapped = mapWith(
      baseItem({
        ...transferItem,
        isGRC20Transfer: true,
        func: [{ funcType: 'Transfer', messageType: '/vm.m_call', pkgPath: '' }],
      }),
      'g1sender',
    );

    expect(mapped.typeName).toBe('Send');
    expect(mapped.description).toBe('To: g1recipient');
  });

  it('marks a GRC20 transfer, also when its denom is missing', () => {
    const amountOut = { denom: '', value: '5' };
    expect(mapOne(baseItem({ func: [{ funcType: 'Transfer', messageType: '/vm.m_call', pkgPath: 'gno.land/r/a/b' }], isGRC20Transfer: true, amountOut })))
      .toMatchObject({ isTokenTransfer: true, amount: { value: '5', denom: 'ugnot' } });
    expect(mapOne(baseItem()).isTokenTransfer).toBeUndefined();
  });

  it('shows the sender (From) for a received GRC20 transfer', () => {
    const mapped = mapWith(
      baseItem({
        ...transferItem,
        isGRC20Transfer: true,
        func: [{ funcType: 'Transfer', messageType: '/vm.m_call', pkgPath: '' }],
      }),
      'g1recipient',
    );

    expect(mapped.typeName).toBe('Receive');
    expect(mapped.description).toBe('From: g1sender');
  });
});

describe('TransactionHistoryMapper package approval and unknown message types', () => {
  it('maps /vm.m_enable_package to an Enable Package row', () => {
    const mapped = mapOne(
      baseItem({
        amountOut: { denom: 'ugnot', value: '0' },
        func: [
          { funcType: 'EnablePkg', messageType: '/vm.m_enable_package', pkgPath: 'gno.land/r/x' },
        ],
      }),
    );

    expect(mapped.type).toBe('CONTRACT_CALL');
    expect(mapped.typeName).toBe('Package Approval');
    expect(mapped.title).toBe('Enable Package');
  });

  // Older API deployments and the per-token GRC20 history endpoint return the
  // raw stored message type with an empty funcType. The row must still get a
  // title instead of rendering blank.
  it('maps the raw enable_package message type with an empty funcType', () => {
    const mapped = mapOne(
      baseItem({ func: [{ funcType: '', messageType: 'enable_package', pkgPath: '' }] }),
    );

    expect(mapped.typeName).toBe('Package Approval');
    expect(mapped.title).toBe('Enable Package');
  });

  it('maps /vm.m_reject_package to a Reject Package row', () => {
    const mapped = mapOne(
      baseItem({ func: [{ funcType: '', messageType: '/vm.m_reject_package', pkgPath: '' }] }),
    );

    expect(mapped.title).toBe('Reject Package');
  });

  it('maps /vm.m_run to a Run row using the sent amount', () => {
    const mapped = mapOne(
      baseItem({
        amountOut: { denom: 'ugnot', value: '500' },
        func: [{ funcType: 'MsgRun', messageType: '/vm.m_run', pkgPath: '' }],
      }),
    );

    expect(mapped.type).toBe('CONTRACT_CALL');
    expect(mapped.title).toBe('Run');
    expect(mapped.amount).toEqual({ value: '500', denom: 'ugnot' });
  });

  it('derives a title from an unknown message type when funcType is empty', () => {
    const mapped = mapOne(
      baseItem({ func: [{ funcType: '', messageType: '/vm.m_some_new_thing', pkgPath: '' }] }),
    );

    expect(mapped.title).toBe('Some New Thing');
  });

  it('falls back to Contract Interaction when both funcType and messageType are empty', () => {
    const mapped = mapOne(baseItem({ func: [{ funcType: '', messageType: '', pkgPath: '' }] }));

    expect(mapped.title).toBe('Contract Interaction');
  });

  it('never renders an empty title for a single-message vm.m_call', () => {
    const mapped = mapOne(
      baseItem({ func: [{ funcType: '', messageType: '/vm.m_call', pkgPath: 'gno.land/r/x' }] }),
    );

    expect(mapped.title).toBe('Call');
  });
});

describe('TransactionHistoryMapper GnoSwap swaps', () => {
  const call = (path: string, funcType: string): TransactionHistoryItem['func'][number] => ({
    funcType,
    messageType: '/vm.m_call',
    pkgPath: `gno.land/r/${path}`,
  });
  const mapCalls = (...func: TransactionHistoryItem['func']): ReturnType<typeof mapOne> =>
    mapOne(baseItem({ func, messageCount: func.length }));
  const deposit = call('gnoland/wugnot', 'Deposit');
  const approve = call('gnoland/wugnot', 'Approve');
  const swap = call('gnoswap/router', 'ExactInSwapRoute');

  it.each([
    ['one funded with GNOT', [deposit, approve, swap]],
    ['one of tokens', [approve, swap]],
    ['a single call', [swap]],
    ['a versioned router', [approve, call('gnoswap/v1/router', 'ExactOutSwapRoute')]],
  ])('names %s a swap', (_name, func) => {
    const mapped = mapCalls(...func);
    expect(mapped).toMatchObject({ title: 'Swap', typeName: 'Swap' });
    expect(mapped.extraInfo).toBe(func.length > 1 ? `+${func.length - 1}` : undefined);
  });

  it.each([
    ['a wrap', [deposit, approve], 'Deposit'],
    ['another action of the router', [approve, call('gnoswap/router', 'SetSwapFee')], 'Approve'],
    ['another realm', [approve, call('x/router', 'ExactInSwapRoute')], 'Approve'],
    ['a swap beside something else', [call('gnoswap/gns', 'Transfer'), approve, swap], 'Transfer'],
  ])('keeps the title of %s', (_name, func, title) => {
    expect(mapCalls(...func)).toMatchObject({ title, extraInfo: `+${func.length - 1}` });
  });
});

describe('TransactionHistoryMapper GRC20 token-ID denom normalization', () => {
  it('strips the numeric sequence suffix from a full token ID denom', () => {
    expect(normalizeTokenDenom('gno.land/r/gnoswap/gns.GNS.0000000')).toBe(
      'gno.land/r/gnoswap/gns.GNS',
    );
  });

  it('strips a cford32 sequence that carries letters', () => {
    const realm = 'gno.land/r/g1n4pl5uc4yt5r96m9w6fmdznx3x0jyg8l6arhmt/gnomi/padv3';
    expect(normalizeTokenDenom(`${realm}.JUAN.000000c`)).toBe(`${realm}.JUAN`);
    expect(normalizeTokenDenom(`${realm}.PONZI.000000a`)).toBe(`${realm}.PONZI`);
    // seqid's 13-character form, used from 2^34 on.
    expect(normalizeTokenDenom('gno.land/r/demo/foo.FOO.g000000000000')).toBe(
      'gno.land/r/demo/foo.FOO',
    );
  });

  it('leaves token keys, package paths and native denoms untouched', () => {
    expect(normalizeTokenDenom('gno.land/r/gnoswap/gns.GNS')).toBe('gno.land/r/gnoswap/gns.GNS');
    expect(normalizeTokenDenom('gno.land/r/gnoswap/gns')).toBe('gno.land/r/gnoswap/gns');
    expect(normalizeTokenDenom('ugnot')).toBe('ugnot');
    // A token key whose symbol happens to look like a sequence keeps its symbol.
    expect(normalizeTokenDenom('gno.land/r/akkadia/beta/abt.abt')).toBe(
      'gno.land/r/akkadia/beta/abt.abt',
    );
    expect(normalizeTokenDenom('gno.land/r/demo/foo.0000000')).toBe('gno.land/r/demo/foo.0000000');
  });

  it('keeps a dotted symbol whole, with or without a sequence', () => {
    expect(normalizeTokenDenom('gno.land/r/x/usdc.USDC.e.0000000')).toBe('gno.land/r/x/usdc.USDC.e');
    expect(normalizeTokenDenom('gno.land/r/x/usdc.USDC.e')).toBe('gno.land/r/x/usdc.USDC.e');
    expect(normalizeTokenDenom('gno.land/r/x/lp.GNS.v2')).toBe('gno.land/r/x/lp.GNS.v2');
  });

  // The per-token GRC20 history endpoint reports amounts in the API token ID;
  // the wallet's token metadata is keyed by `{packagePath}.{symbol}`.
  it('normalizes the amount denom of a per-token GRC20 transfer row', () => {
    const mapped = mapWith(
      baseItem({
        amountIn: { denom: 'gno.land/r/gnoswap/gns.GNS.0000000', value: '0' },
        amountOut: { denom: 'gno.land/r/gnoswap/gns.GNS.0000000', value: '1000000' },
        func: [
          { funcType: 'Transfer', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/gns' },
        ],
        isGRC20Transfer: true,
        fromAddress: 'g1master',
        toAddress: 'g1recipient',
      }),
      'g1master',
    );

    expect(mapped.title).toBe('Send');
    expect(mapped.amount).toEqual({ value: '1000000', denom: 'gno.land/r/gnoswap/gns.GNS' });
  });
});

describe('TransactionHistoryMapper called realms', () => {
  const call = baseItem({
    func: [{ funcType: 'SwapRoute', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/router' }],
    callerAddress: 'g1master',
    toAddress: '',
  });

  it('lists the realms the account itself called', () => {
    expect(mapWith(call, 'g1master').calledRealms).toEqual(['gno.land/r/gnoswap/router']);
  });

  it('leaves out calls of someone else, and messages that are no calls', () => {
    expect(mapWith(call, 'g1other').calledRealms).toBeUndefined();
    expect(mapOne(baseItem()).calledRealms).toBeUndefined();
  });
});
