import { toBase64 } from '@cosmjs/encoding';

import { TransactionHistoryItem } from '../../../../../../src/infrastructure/http/onbloc-api.client';
import { mapApiHistoryItem, swapFromActions, titleFromMessageType, toHexHash, wrapFromActions } from '../../../../../../src/repositories/chain/gno/history/gno-api-history.mapper';

const ME = 'g1me';
const HASH = 'ab'.repeat(32);
const item = (overrides: Partial<TransactionHistoryItem> = {}): TransactionHistoryItem => ({
  amountIn: { denom: 'ugnot', value: '5' },
  amountOut: { denom: 'ugnot', value: '9' },
  blockHeight: 10,
  fee: { denom: 'ugnot', value: '1000' },
  func: [{ funcType: '', messageType: '/bank.MsgSend', pkgPath: '' }],
  isGRC20Transfer: false,
  isGRC721Transfer: false,
  messageCount: 1,
  successYn: true,
  timestamp: '2026-11-20T10:00:00Z',
  fromAddress: 'g1other',
  toAddress: ME,
  txHash: HASH,
  ...overrides,
});
const withMessage = (messageType: string, funcType = '', overrides: Partial<TransactionHistoryItem> = {}) =>
  mapApiHistoryItem(item({ func: [{ funcType, messageType, pkgPath: 'gno.land/r/demo/x' }], ...overrides }), ME);

describe('toHexHash', () => {
  it('lowercases hex hashes', () => {
    expect(toHexHash('AB'.repeat(32))).toBe(HASH);
    expect(toHexHash(HASH)).toBe(HASH);
  });

  it('converts base64 hashes', () => {
    expect(toHexHash(toBase64(new Uint8Array(32).fill(0xab)))).toBe(HASH);
  });

  it('returns undecodable input unchanged', () => {
    expect(toHexHash('not base64!')).toBe('not base64!');
  });
});

describe('titleFromMessageType', () => {
  it.each([
    ['/vm.m_call', 'Call'],
    ['/auth.m_create_session', 'Create Session'],
    ['/auth.m_revoke_all_sessions', 'Revoke All Sessions'],
    ['/bank.MsgSend', 'MsgSend'],
    ['/vm.m__double', 'Double'],
    ['plain', 'Plain'],
    ['', 'Contract Interaction'],
    ['/./', 'Contract Interaction'],
    [undefined, 'Contract Interaction'],
  ])('%p → %p', (messageType, title) => {
    expect(titleFromMessageType(messageType)).toBe(title);
  });
});

describe('mapApiHistoryItem', () => {
  it('maps the common fields', () => {
    expect(mapApiHistoryItem(item(), ME)).toEqual({
      hash: HASH,
      height: 10,
      status: 'SUCCESS',
      networkFee: { value: '1000', denom: 'ugnot' },
      from: 'g1other',
      to: ME,
      timestamp: '2026-11-20T10:00:00Z',
      type: 'TRANSFER',
      typeName: 'Received',
      title: 'Received',
      direction: 'in',
      amount: { value: '5', denom: 'ugnot' },
    });
  });

  it('maps failures and blank addresses', () => {
    expect(mapApiHistoryItem(item({ successYn: false, fromAddress: '', toAddress: '' }), ME)).toMatchObject({ status: 'FAIL', from: undefined, to: undefined, title: 'Sent', direction: 'out' });
  });

  it('counts multi-message transactions', () => {
    expect(withMessage('/vm.m_call', 'Swap', { messageCount: 3 })).toMatchObject({ type: 'MULTI_CONTRACT_CALL', typeName: 'Swap', title: 'Swap', direction: 'in', extraInfo: '+2' });
    expect(withMessage('/vm.m_call', '', { messageCount: 2, toAddress: 'g1x' })).toMatchObject({ title: 'Call', direction: 'none', extraInfo: '+1' });
  });

  it('maps sends with the outgoing amount', () => {
    expect(mapApiHistoryItem(item({ fromAddress: ME, toAddress: 'g1x' }), ME)).toMatchObject({ type: 'TRANSFER', title: 'Sent', direction: 'out', amount: { value: '9', denom: 'ugnot' } });
  });

  it('maps GRC20 transfers and normalizes sequenced denoms', () => {
    expect(withMessage('/vm.m_call', 'Transfer', { isGRC20Transfer: true, amountIn: { denom: 'gno.land/r/gnoswap/gns.GNS.0000000', value: '42' } }))
      .toMatchObject({ type: 'TRANSFER', title: 'Received', amount: { value: '42', denom: 'gno.land/r/gnoswap/gns.GNS' } });
  });

  it('fills missing amount parts and drops empty amounts', () => {
    expect(mapApiHistoryItem(item({ amountIn: { denom: '', value: '7' } }), ME).amount).toEqual({ value: '7', denom: 'ugnot' });
    expect(mapApiHistoryItem(item({ amountIn: { denom: 'ugnot', value: '' } }), ME).amount).toEqual({ value: '0', denom: 'ugnot' });
    expect(mapApiHistoryItem(item({ amountIn: { denom: '', value: '' } }), ME).amount).toBeUndefined();
    expect(mapApiHistoryItem(item({ amountIn: undefined as never }), ME).amount).toBeUndefined();
    expect(mapApiHistoryItem(item({ fee: { denom: '', value: '1' } }), ME).networkFee).toEqual({ value: '1', denom: '' });
    expect(mapApiHistoryItem(item({ fee: undefined as never }), ME).networkFee).toBeUndefined();
  });

  it('maps contract calls and GRC721 transfers', () => {
    expect(withMessage('/vm.m_call', 'Mint')).toMatchObject({ type: 'CONTRACT_CALL', typeName: 'Contract Interaction', title: 'Mint', direction: 'none', amount: { value: '9' } });
  });

  const NFT = 'gno.land/r/demo/nft';
  const grc721 = (overrides: Partial<TransactionHistoryItem>) => withMessage('/vm.m_call', 'TransferFrom', {
    isGRC721Transfer: true,
    amountIn: { denom: NFT, value: '7' },
    amountOut: { denom: NFT, value: '42' },
    ...overrides,
  });

  it.each([
    ['received', { fromAddress: 'g1other', toAddress: ME }, 'in', '7'],
    ['sent', { fromAddress: ME, toAddress: 'g1other' }, 'out', '42'],
    ['sent to itself', { fromAddress: ME, toAddress: ME }, 'in', '7'],
    ['moved between others by the account', { fromAddress: 'g1a', toAddress: 'g1b' }, 'none', '42'],
  ])('maps a GRC721 transfer %s, reading the token id, not a quantity, from the matching side', (_name, addresses, direction, tokenId) => {
    expect(grc721(addresses)).toMatchObject({
      type: 'TRANSFER_GRC721',
      title: 'TransferFrom',
      from: addresses.fromAddress,
      to: addresses.toAddress,
      direction,
      nft: { tokenId, pkgPath: NFT },
    });
  });

  it('keeps token id 0 when both sides are zero or missing', () => {
    expect(grc721({ fromAddress: 'g1other', toAddress: ME, amountIn: { denom: NFT, value: '0' }, amountOut: { denom: '', value: '' } }))
      .toMatchObject({ direction: 'in', nft: { tokenId: '0', pkgPath: NFT } });
  });

  it('keeps a large token id unchanged, as a string', () => {
    const big = '99999999999999999999';

    expect(grc721({ fromAddress: ME, toAddress: 'g1other', amountOut: { denom: NFT, value: big } }))
      .toMatchObject({ direction: 'out', nft: { tokenId: big, pkgPath: NFT } });
  });

  it('falls back to the other side when the matching side is zero but the other side has a real id (a Mint with no sender)', () => {
    expect(grc721({ fromAddress: '', toAddress: ME, amountIn: { denom: '', value: '' }, amountOut: { denom: NFT, value: '5' } }))
      .toMatchObject({ direction: 'in', nft: { tokenId: '5', pkgPath: NFT } });
  });

  it('falls back to the other side for a non-viewer move too', () => {
    expect(grc721({ fromAddress: 'g1a', toAddress: 'g1b', amountOut: { denom: '', value: '0' }, amountIn: { denom: NFT, value: '9' } }))
      .toMatchObject({ direction: 'none', nft: { tokenId: '9', pkgPath: NFT } });
  });

  it.each([
    ['received', { fromAddress: 'g1other', toAddress: ME }],
    ['sent', { fromAddress: ME, toAddress: 'g1other' }],
  ])('ignores a native-coin placeholder side and keeps the NFT side\'s id 0, %s', (_name, addresses) => {
    expect(grc721({ ...addresses, amountIn: { denom: 'ugnot', value: '0' }, amountOut: { denom: NFT, value: '0' } }))
      .toMatchObject({ nft: { tokenId: '0', pkgPath: NFT } });
    expect(grc721({ ...addresses, amountIn: { denom: NFT, value: '0' }, amountOut: { denom: 'ugnot', value: '0' } }))
      .toMatchObject({ nft: { tokenId: '0', pkgPath: NFT } });
  });

  it('never reads a native-coin side as an id, even with a non-zero value', () => {
    expect(grc721({ fromAddress: 'g1other', toAddress: ME, amountIn: { denom: NFT, value: '0' }, amountOut: { denom: 'ugnot', value: '5' } }))
      .toMatchObject({ nft: { tokenId: '0', pkgPath: NFT } });
  });

  it('omits the id for an operator transfer between two other accounts when the API gives only placeholder zeros', () => {
    expect(grc721({ fromAddress: 'g1a', toAddress: 'g1b', amountIn: { denom: NFT, value: '0' }, amountOut: { denom: NFT, value: '0' } }))
      .toMatchObject({ direction: 'none', nft: undefined });
  });

  it('shows a non-zero id for an operator transfer between two other accounts', () => {
    expect(grc721({ fromAddress: 'g1a', toAddress: 'g1b', amountIn: { denom: NFT, value: '27' }, amountOut: { denom: '', value: '0' } }))
      .toMatchObject({ direction: 'none', nft: { tokenId: '27', pkgPath: NFT } });
  });

  it('does not accept a placeholder 0 on a failed transfer', () => {
    expect(grc721({ successYn: false, fromAddress: 'g1other', toAddress: ME, amountIn: { denom: NFT, value: '0' }, amountOut: { denom: '', value: '' } }))
      .toMatchObject({ nft: undefined });
  });

  it('falls back to the other side\'s id 0 when the matching side is missing (a Mint with no sender, id 0)', () => {
    expect(grc721({ fromAddress: '', toAddress: ME, amountIn: { denom: '', value: '' }, amountOut: { denom: NFT, value: '0' } }))
      .toMatchObject({ direction: 'in', nft: { tokenId: '0', pkgPath: NFT } });
  });

  it('a GRC721 transfer never carries an amount', () => {
    expect(grc721({}).amount).toBeUndefined();
  });

  it('strips the symbol and sequence from a GRC721 denom shaped like a GRC20 registry key', () => {
    expect(grc721({ amountIn: { denom: `${NFT}.SEAL.0000000`, value: '2' }, fromAddress: 'g1other', toAddress: ME }))
      .toMatchObject({ nft: { tokenId: '2', pkgPath: NFT } });
  });

  it('maps a burn (no recipient) with the id on the sent side', () => {
    expect(grc721({ fromAddress: ME, toAddress: '', amountOut: { denom: NFT, value: '3' }, amountIn: { denom: '', value: '' } }))
      .toMatchObject({ direction: 'out', from: ME, to: undefined, nft: { tokenId: '3', pkgPath: NFT } });
  });

  it('keeps a plain contract call without a direction', () => {
    expect(withMessage('/vm.m_call', 'Mint', { fromAddress: ME, toAddress: 'g1x' })).toMatchObject({ direction: 'none', amount: { value: '9' } });
  });

  it('maps package deployments', () => {
    expect(withMessage('/vm.m_addpkg')).toMatchObject({ type: 'ADD_PACKAGE', typeName: 'Add Package', title: 'AddPkg', direction: 'none' });
    expect(withMessage('/vm.m_addpkg').amount).toBeUndefined();
  });

  it.each(['/auth.m_create_session', '/auth.m_revoke_session', '/auth.m_revoke_all_sessions'])('maps session message %s', (type) => {
    expect(withMessage(type)).toMatchObject({ type: 'CONTRACT_CALL', typeName: 'Session Account', direction: 'none' });
  });

  it.each([['/vm.m_enable_package', 'Enable Package'], ['/vm.m_reject_package', 'Reject Package']])('maps package approval %s', (type, title) => {
    expect(withMessage(type)).toMatchObject({ type: 'CONTRACT_CALL', typeName: 'Package Approval', title });
  });

  it('maps MsgRun', () => {
    expect(withMessage('/vm.m_run', 'ignored')).toMatchObject({ type: 'CONTRACT_CALL', typeName: 'Run', title: 'Run', amount: { value: '9' } });
  });

  it('maps unknown or missing messages as contract interactions', () => {
    expect(withMessage('/foo.m_bar_baz')).toMatchObject({ type: 'CONTRACT_CALL', typeName: 'Contract Interaction', title: 'Bar Baz' });
    expect(mapApiHistoryItem(item({ func: [] }), ME)).toMatchObject({ type: 'CONTRACT_CALL', title: 'Contract Interaction' });
    expect(mapApiHistoryItem(item({ func: undefined as never }), ME)).toMatchObject({ type: 'CONTRACT_CALL', title: 'Contract Interaction' });
  });

  describe('GnoSwap swaps', () => {
    const GNS = 'gno.land/r/gnoswap/gns.GNS';
    const swapItem = (overrides: Partial<TransactionHistoryItem> = {}): TransactionHistoryItem => item({
      messageCount: 4,
      fromAddress: ME,
      toAddress: '',
      func: [
        { funcType: 'Deposit', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoland/wugnot' },
        { funcType: 'Approve', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoland/wugnot' },
        { funcType: 'ExactInSwapRoute', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/router' },
        { funcType: 'Approve', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoland/wugnot' },
      ],
      amountOut: { denom: 'ugnot', value: '1000000' },
      amountIn: { denom: `${GNS}.0000000`, value: '4550753' },
      ...overrides,
    });

    it('maps a multi-message router swap with both amounts', () => {
      expect(mapApiHistoryItem(swapItem(), ME)).toMatchObject({
        type: 'SWAP',
        typeName: 'Swap',
        title: 'Swapped',
        direction: 'none',
        amount: { value: '1000000', denom: 'ugnot' },
        swap: { sent: { value: '1000000', denom: 'ugnot' }, received: { value: '4550753', denom: GNS } },
      });
      expect(mapApiHistoryItem(swapItem(), ME).extraInfo).toBeUndefined();
    });

    it.each([
      ['an exact-out route on a versioned router', { funcType: 'ExactOutSwapRoute', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/v1/router' }],
      ['an unnamed router call', { funcType: '', messageType: '/vm.m_call', pkgPath: 'gno.land/r/gnoswap/router' }],
    ])('detects %s', (_name, func) => {
      expect(mapApiHistoryItem(swapItem({ messageCount: 1, func: [func] }), ME).type).toBe('SWAP');
    });

    it('omits the swap sides when an amount is missing or zero', () => {
      expect(mapApiHistoryItem(swapItem({ amountIn: { denom: '', value: '' } }), ME)).toMatchObject({ type: 'SWAP', amount: { value: '1000000' }, swap: undefined });
      expect(mapApiHistoryItem(swapItem({ amountOut: { denom: 'ugnot', value: '0' } }), ME)).toMatchObject({ type: 'SWAP', amount: undefined, swap: undefined });
      expect(mapApiHistoryItem(swapItem({ successYn: false }), ME)).toMatchObject({ type: 'SWAP', status: 'FAIL', swap: undefined });
    });

    it('leaves other GnoSwap realms and look-alike paths as contract calls', () => {
      const call = (pkgPath: string, funcType = 'ExactInSwapRoute') => mapApiHistoryItem(item({ func: [{ funcType, messageType: '/vm.m_call', pkgPath }] }), ME).type;

      expect(call('gno.land/r/gnoswap/pool', 'CreatePool')).toBe('CONTRACT_CALL');
      expect(call('gno.land/r/gnoswap/router', 'SetSwapFee')).toBe('CONTRACT_CALL');
      expect(call('gno.land/r/evil/gnoswap/router')).toBe('CONTRACT_CALL');
      expect(call('gno.land/r/gnoswap/routerx')).toBe('CONTRACT_CALL');
    });
  });
});

describe('wugnot wraps', () => {
  const WUGNOT = 'gno.land/r/gnoland/wugnot';
  const wrapItem = (funcType: string, overrides: Partial<TransactionHistoryItem> = {}): TransactionHistoryItem => item({
    fromAddress: ME,
    toAddress: '',
    func: [{ funcType, messageType: '/vm.m_call', pkgPath: WUGNOT }],
    amountIn: { denom: 'ugnot', value: '0' },
    amountOut: { denom: 'ugnot', value: '0' },
    ...overrides,
  });

  it('maps a Deposit with the GNOT sent as a wrap of both sides', () => {
    expect(mapApiHistoryItem(wrapItem('Deposit', { amountOut: { denom: 'ugnot', value: '2000000' } }), ME)).toMatchObject({
      type: 'WRAP',
      typeName: 'Wrap',
      title: 'Wrapped',
      direction: 'none',
      amount: { value: '2000000', denom: 'ugnot' },
      swap: { sent: { value: '2000000', denom: 'ugnot' }, received: { value: '2000000', denom: `${WUGNOT}.wugnot` } },
    });
  });

  it('leaves the amounts of a failed wrap or swap out', () => {
    expect(mapApiHistoryItem(wrapItem('Deposit', { successYn: false, amountOut: { denom: 'ugnot', value: '2000000' } }), ME))
      .toMatchObject({ type: 'WRAP', status: 'FAIL', amount: undefined, swap: undefined });
  });

  it('maps a Withdraw as an unwrap, leaving the sides to the detail when the list has no amount', () => {
    expect(mapApiHistoryItem(wrapItem('Withdraw'), ME)).toMatchObject({ type: 'UNWRAP', typeName: 'Unwrap', title: 'Unwrapped', amount: undefined, swap: undefined });
    expect(mapApiHistoryItem(wrapItem('Withdraw', { amountIn: { denom: 'ugnot', value: '7' } }), ME).swap)
      .toEqual({ sent: { value: '7', denom: `${WUGNOT}.wugnot` }, received: { value: '7', denom: 'ugnot' } });
  });

  it('accepts the legacy demo path and ignores non-GNOT amounts', () => {
    expect(mapApiHistoryItem(wrapItem('Deposit', { func: [{ funcType: 'Deposit', messageType: '/vm.m_call', pkgPath: 'gno.land/r/demo/wugnot' }] }), ME).type).toBe('WRAP');
    expect(mapApiHistoryItem(wrapItem('Withdraw', { amountOut: { denom: `${WUGNOT}.wugnot`, value: '5' } }), ME).swap).toBeUndefined();
  });

  it('keeps other wugnot calls, look-alike realms and batched deposits as before', () => {
    expect(mapApiHistoryItem(wrapItem('Approve'), ME).type).toBe('CONTRACT_CALL');
    expect(mapApiHistoryItem(wrapItem('Deposit', { func: [{ funcType: 'Deposit', messageType: '/vm.m_call', pkgPath: 'gno.land/r/evil/wugnot' }] }), ME).type).toBe('CONTRACT_CALL');
    expect(mapApiHistoryItem(wrapItem('Deposit', { messageCount: 2 }), ME).type).toBe('MULTI_CONTRACT_CALL');
    expect(mapApiHistoryItem(wrapItem('Deposit', { func: [{ funcType: 'Deposit', messageType: '/vm.m_run', pkgPath: WUGNOT }] }), ME).type).toBe('CONTRACT_CALL');
  });
});

describe('wrapFromActions', () => {
  const grc20 = (type: string, assetType: string, value: string) => ({ tag: 'grc20', type, assets: [{ assetType, key: 'amount', value }] });

  it('reads a wrap from the wugnot mint and an unwrap from the burn', () => {
    const actions = [grc20('mint', 'gno.land/r/gnoland/wugnot.wugnot.0000000', '30'), grc20('burn', 'gno.land/r/gnoland/wugnot.wugnot.0000000', '12')];

    expect(wrapFromActions(actions, false)).toEqual({ sent: { value: '30', denom: 'ugnot' }, received: { value: '30', denom: 'gno.land/r/gnoland/wugnot.wugnot' } });
    expect(wrapFromActions(actions, true)).toEqual({ sent: { value: '12', denom: 'gno.land/r/gnoland/wugnot.wugnot' }, received: { value: '12', denom: 'ugnot' } });
  });

  it('ignores other tokens, malformed or zero amounts', () => {
    expect(wrapFromActions([grc20('mint', 'gno.land/r/gnoswap/gns.GNS.0000000', '5')], false)).toBeNull();
    expect(wrapFromActions([grc20('mint', 'gno.land/r/gnoland/wugnot.wugnot', 'x')], false)).toBeNull();
    expect(wrapFromActions([grc20('burn', 'gno.land/r/gnoland/wugnot.wugnot', '0')], true)).toBeNull();
    expect(wrapFromActions([], true)).toBeNull();
  });
});

describe('swapFromActions', () => {
  const swap = (amountIn: [string, string], amountOut: [string, string]) => ({
    tag: 'gnoswap',
    type: 'swap',
    assets: [{ assetType: amountIn[0], key: 'amountIn', value: amountIn[1] }, { assetType: amountOut[0], key: 'amountOut', value: amountOut[1] }],
  });

  it('sums split routes and strips token sequences', () => {
    expect(swapFromActions([
      { tag: 'grc20', type: 'approve', assets: [{ assetType: 'x', key: 'amount', value: '1' }] },
      swap(['gno.land/r/gnoland/wugnot.wugnot.0000000', '10'], ['gno.land/r/gnoswap/gns.GNS', '30']),
      swap(['gno.land/r/gnoland/wugnot.wugnot', '5'], ['gno.land/r/gnoswap/gns.GNS', '12']),
    ])).toEqual({ sent: { value: '15', denom: 'gno.land/r/gnoland/wugnot.wugnot' }, received: { value: '42', denom: 'gno.land/r/gnoswap/gns.GNS' } });
  });

  describe('wrapped GNOT around the route', () => {
    const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
    const GNS = 'gno.land/r/gnoswap/gns.GNS';
    const wugnot = (type: string, value: string) => ({ tag: 'grc20', type, assets: [{ assetType: `${WUGNOT}.0000000`, key: 'amount', value }] });

    it('reports the GNOT wrapped into the route as the amount sent', () => {
      expect(swapFromActions([wugnot('approve', '62'), wugnot('mint', '62'), swap([WUGNOT, '62'], [GNS, '252'])]))
        .toEqual({ sent: { value: '62', denom: 'ugnot' }, received: { value: '252', denom: GNS } });
      // A deposit above what the route used (exact-out) still covers it.
      expect(swapFromActions([wugnot('mint', '70'), swap([WUGNOT, '62'], [GNS, '252'])])?.sent).toEqual({ value: '62', denom: 'ugnot' });
    });

    it('reports the GNOT unwrapped from the route as the amount received', () => {
      expect(swapFromActions([swap([GNS, '252'], [WUGNOT, '62']), wugnot('burn', '62')]))
        .toEqual({ sent: { value: '252', denom: GNS }, received: { value: '62', denom: 'ugnot' } });
    });

    it('keeps wugnot the wallet already held, or only partly wrapped', () => {
      expect(swapFromActions([wugnot('approve', '62'), swap([WUGNOT, '62'], [GNS, '252'])])?.sent).toEqual({ value: '62', denom: WUGNOT });
      expect(swapFromActions([wugnot('mint', '30'), swap([WUGNOT, '62'], [GNS, '252'])])?.sent).toEqual({ value: '62', denom: WUGNOT });
      // A mint pairs only with the sent side and a burn only with the received side.
      expect(swapFromActions([wugnot('burn', '62'), swap([WUGNOT, '62'], [GNS, '252'])])?.sent).toEqual({ value: '62', denom: WUGNOT });
      expect(swapFromActions([wugnot('mint', '62'), swap([GNS, '252'], [WUGNOT, '62'])])?.received).toEqual({ value: '62', denom: WUGNOT });
    });
  });

  it('gives up on mixed tokens on one side or a missing amount', () => {
    expect(swapFromActions([swap(['a.A', '1'], ['b.B', '2']), swap(['c.C', '1'], ['b.B', '2'])])).toBeNull();
    expect(swapFromActions([swap(['a.A', '0'], ['b.B', '2'])])).toBeNull();
    expect(swapFromActions([])).toBeNull();
  });
});
