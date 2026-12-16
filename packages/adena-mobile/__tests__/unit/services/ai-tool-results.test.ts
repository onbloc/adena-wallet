import { ActivityDirection, ActivityStatus, ActivityType } from '../../../src/domain/activity';
import { isToolFailure, toToolResultEvent } from '../../../src/services/ai-tool-results';

const ACCOUNT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const OTHER = 'g16tfjyefrgekf0l8zzccjy2c72nh2mscj3h893q';
const HASH = 'AC550AF5DC49FAB2FD27FE457B9AC7E4559A8BB0B6527B77645780101498E64A';
const GNS = 'gno.land/r/gnoswap/gns.GNS';

const json = (value: unknown): string => JSON.stringify(value);
const draw = (name: string, value: unknown) => toToolResultEvent(name, json(value), ACCOUNT);

describe('toToolResultEvent', () => {
  it('draws balances for the wallet account, telling the native coin from a token by its id', () => {
    expect(draw('get_balance', {
      assets: [
        { asset_id: 'ugnot', symbol: 'GNOT', amount: '1500000', decimals: 6, vesting: null, display: '1.5 GNOT' },
        { asset_id: GNS, symbol: 'GNS', amount: '7', decimals: 6, vesting: null, display: '0.000007 GNS' },
      ],
      complete: true,
    })).toEqual({
      type: 'balances',
      account: ACCOUNT,
      assets: [
        { kind: 'native', assetId: 'ugnot', symbol: 'GNOT', amount: '1500000', decimals: 6 },
        { kind: 'token', assetId: GNS, symbol: 'GNS', amount: '7', decimals: 6 },
      ],
    });
  });

  it('drops a balance whose amount or decimals cannot be trusted, and draws nothing when none is left', () => {
    const asset = { asset_id: 'ugnot', symbol: 'GNOT', amount: '1', decimals: 6 };

    expect(draw('get_balance', { assets: [{ ...asset, amount: '-1' }, { ...asset, amount: '1.5' }, { ...asset, decimals: 300 }, { ...asset, decimals: 1.5 }, { ...asset, amount: `1${'0'.repeat(78)}` }] })).toBeNull();
    expect(draw('get_balance', { assets: [{ ...asset, amount: 'x' }, asset] })).toMatchObject({ assets: [{ amount: '1' }] });
    expect(draw('get_balance', { assets: [] })).toBeNull();
  });

  it('draws the NFTs of each collection with the collection key and path the app resolves them by', () => {
    expect(draw('get_nfts', {
      collections: [
        { token_key: 'gno.land/r/demo/foo.FOO.0000000', path: 'gno.land/r/demo/foo', name: 'Foo', symbol: 'FOO', count: 2, nft_ids: ['1', '7'], ids_complete: true },
        { token_key: 'gno.land/r/demo/bar.BAR', path: 'gno.land/r/demo/bar', name: null, symbol: null, count: 1, nft_ids: ['a b'], ids_complete: true },
      ],
      complete: true,
    })).toEqual({
      type: 'nfts',
      address: ACCOUNT,
      items: [
        { collectionId: 'gno.land/r/demo/foo.FOO.0000000', packagePath: 'gno.land/r/demo/foo', nftId: '1' },
        { collectionId: 'gno.land/r/demo/foo.FOO.0000000', packagePath: 'gno.land/r/demo/foo', nftId: '7' },
      ],
    });
  });

  it('draws a transaction list: a call as a contract interaction, a plain coin movement as a transfer', () => {
    const event = draw('list_transactions', {
      items: [
        { hash: HASH, height: 100, timestamp: '2026-11-26T15:27:00Z', success: true, fee: { value: '1000000', denom: 'ugnot' }, amount_in: null, amount_out: { value: '15000000', denom: 'ugnot' }, calls: [] },
        { hash: HASH.replace('AC', 'AD'), height: 101, timestamp: '2026-11-26T15:28:00Z', success: false, fee: null, amount_in: null, amount_out: null, calls: [{ func: 'Swap', package: 'gno.land/r/gnoswap/router' }, { func: 'Approve', package: 'gno.land/r/gnoswap/gns' }] },
        { hash: HASH.replace('AC', 'AE'), height: 102, timestamp: '2026-11-26T15:29:00Z', success: true, fee: null, amount_in: { value: '2000000', denom: 'ugnot' }, amount_out: { value: '0', denom: 'ugnot' }, calls: [] },
      ],
      next_cursor: null,
    });

    expect(event).toMatchObject({ type: 'activities', address: ACCOUNT });

    const [sent, call, received] = event?.type === 'activities' ? event.activities : [];

    expect(sent).toMatchObject({ hash: HASH.toLowerCase(), type: ActivityType.TRANSFER, title: 'Sent', direction: ActivityDirection.OUT, amount: { value: '15000000', denom: 'ugnot' }, networkFee: { value: '1000000', denom: 'ugnot' }, status: ActivityStatus.SUCCESS });
    expect(call).toMatchObject({ type: ActivityType.MULTI_CONTRACT_CALL, title: 'Swap', extraInfo: '+1', direction: ActivityDirection.NONE, status: ActivityStatus.FAIL, amount: undefined });
    expect(received).toMatchObject({ type: ActivityType.TRANSFER, title: 'Received', direction: ActivityDirection.IN, amount: { value: '2000000', denom: 'ugnot' } });
  });

  it('draws a transfer list one line per transaction from the account\'s side, with the token sequence stripped', () => {
    const event = draw('list_transfers', {
      items: [
        {
          hash: HASH,
          height: 100,
          timestamp: '2026-11-26T15:27:00Z',
          transfers: [
            { direction: 'other', from_address: OTHER, to_address: OTHER, amount: { denom: 'ugnot', symbol: 'GNOT', value: '1', decimals: 6, token_ids: null } },
            { direction: 'in', from_address: OTHER, from_label: null, to_address: ACCOUNT, to_label: null, amount: { denom: `${GNS}.0000001`, symbol: 'GNS', value: '5000000', decimals: 6, token_ids: null } },
          ],
        },
        { hash: HASH.replace('AC', 'AD'), height: 101, timestamp: '2026-11-26T15:28:00Z', transfers: [{ direction: 'out', from_address: ACCOUNT, to_address: OTHER, amount: { denom: 'gno.land/r/demo/foo.FOO', symbol: 'FOO', value: '1', decimals: 0, token_ids: ['3'] } }] },
        { hash: HASH.replace('AC', 'AE'), height: 102, timestamp: '2026-11-26T15:29:00Z', transfers: [] },
      ],
      page: 1,
      has_next: false,
      next_call: null,
      truncated: false,
    });
    const activities = event?.type === 'activities' ? event.activities : [];

    expect(activities).toHaveLength(2);
    expect(activities[0]).toMatchObject({ hash: HASH.toLowerCase(), type: ActivityType.TRANSFER, direction: ActivityDirection.IN, from: OTHER, to: ACCOUNT, amount: { value: '5000000', denom: GNS } });
    expect(activities[1]).toMatchObject({ type: ActivityType.TRANSFER_GRC721, direction: ActivityDirection.OUT, amount: { value: '1', denom: 'gno.land/r/demo/foo.FOO' } });
  });

  it('draws no card for a token\'s transfers across all accounts, which belong to no account', () => {
    expect(draw('list_token_transfers', { items: [], page: 1, has_next: false, next_call: null, truncated: false })).toBeNull();
  });

  it('draws a looked-up transfer by what the account did, and any other transaction only as an interaction', () => {
    const detail = { hash: HASH, height: 100, timestamp: '2026-11-26T15:27:00Z', success: true, error_log: null, fee: { value: '1000000', denom: 'ugnot' } };

    expect(draw('get_transaction', { ...detail, types: ['transfer'], net_transfers: [{ address: ACCOUNT, direction: 'sent', asset_type: 'native', amount: { value: '15000000', denom: 'ugnot' } }] })).toEqual({
      type: 'transaction',
      activity: expect.objectContaining({ hash: HASH.toLowerCase(), type: ActivityType.TRANSFER, title: 'Sent', direction: ActivityDirection.OUT, amount: { value: '15000000', denom: 'ugnot' } }),
    });
    expect(draw('get_transaction', { ...detail, types: ['transfer'], net_transfers: [{ address: ACCOUNT, direction: 'received', asset_type: 'grc20', amount: { value: '9', denom: `${GNS}.0000000` } }] })).toMatchObject({ activity: { title: 'Received', direction: ActivityDirection.IN, amount: { value: '9', denom: GNS } } });
    expect(draw('get_transaction', { ...detail, types: ['enable_package'], net_transfers: [] })).toMatchObject({ activity: { type: ActivityType.CONTRACT_CALL, title: 'Contract Interaction', direction: ActivityDirection.NONE } });
    expect(draw('get_transaction', { ...detail, success: false, types: ['transfer'], net_transfers: [{ address: OTHER, direction: 'sent', amount: { value: '1', denom: 'ugnot' } }, { address: 'g1recipient', direction: 'received', amount: { value: '1', denom: 'ugnot' } }] })).toMatchObject({ activity: { type: ActivityType.TRANSFER, title: 'Transfer', direction: ActivityDirection.NONE, status: ActivityStatus.FAIL, from: OTHER, to: 'g1recipient', amount: { value: '1', denom: 'ugnot' } } });
  });

  it('draws nothing for a failed read, a lookup without a card, text or JSON of another shape', () => {
    expect(draw('get_balance', { error: 'lookup_unavailable' })).toBeNull();
    expect(draw('get_chain_status', { chain_id: 'gnoland-1' })).toBeNull();
    expect(draw('list_prices', [])).toBeNull();
    expect(toToolResultEvent('get_balance', 'not json', ACCOUNT)).toBeNull();
    expect(toToolResultEvent('get_balance', '[1]', ACCOUNT)).toBeNull();
    expect(draw('get_transaction', { success: true })).toBeNull();
    expect(draw('get_nfts', { collections: 'x' })).toBeNull();
    expect(draw('list_transactions', { items: [null, 3, { hash: 5 }] })).toBeNull();
  });

  it('keeps no more than the cards can hold', () => {
    const ids = Array.from({ length: 300 }, (_, index) => String(index));
    const nfts = draw('get_nfts', { collections: [{ token_key: 'k', path: 'p', nft_ids: ids }] });

    expect(nfts?.type === 'nfts' ? nfts.items : []).toHaveLength(200);
  });
});

describe('isToolFailure', () => {
  it('is true only for an error answer, not for data or a text result', () => {
    expect(isToolFailure('{"error":"invalid_account_context","detail":"x"}')).toBe(true);
    expect(isToolFailure('{"assets":[]}')).toBe(false);
    expect(isToolFailure('---\nname: send-tokens\n---')).toBe(false);
  });
});
