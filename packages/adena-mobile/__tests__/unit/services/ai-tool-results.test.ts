import { ActivityDirection, ActivityStatus, ActivityType } from '../../../src/domain/activity';
import { AiCardEvent } from '../../../src/domain/ai';
import { cardKey, isToolFailure, mergeCard, toToolResultEvent } from '../../../src/services/ai-tool-results';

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

  it('draws the token and NFT rankings with the sort the tool ranks by', () => {
    const token = { token_id: `${GNS}.0000000`, token_key: GNS, path: 'gno.land/r/gnoswap/gns', symbol: 'GNS', name: 'Gnoswap', decimals: 6, holders: 628, total_supply_display: '155807689.674218', transaction_count_24h: 75, created_at: '2026-09-16T04:34:22Z', creation_source: 'newTokenEvent' };
    const collection = { token_id: 'gno.land/r/gnoswap/gnft.GNFT.0000000', path: 'gno.land/r/gnoswap/gnft', symbol: 'GNFT', name: 'GNOSWAP NFT', created_at: '2026-10-21T10:17:56Z', holders: 27, total_supply: '52' };

    expect(draw('list_active_tokens', { items: [token], truncated: true })).toEqual({
      type: 'ranking',
      ranking: { kind: 'tokens', sort: 'active', truncated: true, items: [{ path: 'gno.land/r/gnoswap/gns', symbol: 'GNS', name: 'Gnoswap', decimals: 6, holders: 628, transactions24h: 75, creationConfirmed: true, createdAt: '2026-09-16T04:34:22Z' }] },
    });
    expect(draw('list_recent_tokens', { items: [{ ...token, holders: null, creation_source: 'firstIndexedEvent' }], truncated: false })).toMatchObject({ ranking: { sort: 'recent', items: [{ holders: null, creationConfirmed: false }] } });
    expect(draw('list_top_holder_tokens', { items: [token], truncated: false })).toMatchObject({ ranking: { kind: 'tokens', sort: 'holders' } });
    expect(draw('list_active_nft_collections', { items: [{ ...collection, mints: 12, transfers: 37, burns: 0, events: 49 }], truncated: false })).toEqual({
      type: 'ranking',
      ranking: { kind: 'collections', sort: 'active', truncated: false, items: [{ id: collection.token_id, symbol: 'GNFT', name: 'GNOSWAP NFT', holders: 27, totalSupply: '52', createdAt: '2026-10-21T10:17:56Z', activity: { mints: 12, transfers: 37, burns: 0, events: 49 } }] },
    });
    expect(draw('list_top_nft_collections', { items: [{ ...collection, total_supply: null }], truncated: false })).toMatchObject({ ranking: { sort: 'top', items: [{ totalSupply: null, activity: undefined }] } });
    expect(draw('list_recent_nft_collections', { items: [collection], truncated: false })).toMatchObject({ ranking: { sort: 'recent' } });
    expect(draw('list_recent_nft_mints', { items: [{ minted_at: '2026-12-16T02:11:14Z', token_id: collection.token_id, path: collection.path, collection_name: 'GNOSWAP NFT', collection_symbol: 'GNFT', nft_id: '51', to: ACCOUNT, transaction_hash: null, block_height: 1890921 }], truncated: false })).toEqual({
      type: 'ranking',
      ranking: { kind: 'mints', truncated: false, items: [{ collectionName: 'GNOSWAP NFT', collectionSymbol: 'GNFT', nftId: '51', to: ACCOUNT, mintedAt: '2026-12-16T02:11:14Z', blockHeight: 1890921 }] },
    });
  });

  it('drops a ranking row with a count or supply that cannot be trusted, and draws nothing when none is left', () => {
    const collection = { token_id: 'k', path: 'p', symbol: 'S', name: 'N', created_at: null, holders: 1, total_supply: '1', mints: 1, transfers: 0, burns: 0, events: 1 };
    const token = { path: 'p', symbol: 'S', name: 'N', decimals: 6, holders: 1, transaction_count_24h: 1, creation_source: 'newTokenEvent' };

    expect(draw('list_active_nft_collections', { items: [{ ...collection, holders: -1 }, { ...collection, events: 1.5 }, { ...collection, mints: undefined }, { ...collection, total_supply: '1.5' }, { ...collection, holders: Number.MAX_SAFE_INTEGER + 1 }] })).toBeNull();
    expect(draw('list_active_nft_collections', { items: [{ ...collection, holders: '5' }, collection] })).toMatchObject({ ranking: { items: [{ id: 'k' }] } });
    expect(draw('list_active_tokens', { items: [{ ...token, decimals: 300 }, { ...token, transaction_count_24h: -2 }, { ...token, path: '' }] })).toBeNull();
    expect(draw('list_recent_nft_mints', { items: [{ collection_name: 'N', collection_symbol: 'S', nft_id: '1', to: ACCOUNT, block_height: 1 }] })).toBeNull();
    expect(draw('list_top_nft_collections', { items: [] })).toBeNull();
  });

  it('keeps no more than the 20 rows a ranking holds', () => {
    const items = Array.from({ length: 30 }, (_, index) => ({ token_id: `k${index}`, symbol: 'S', name: 'N', holders: 1, total_supply: '1' }));
    const event = draw('list_top_nft_collections', { items });

    expect(event?.type === 'ranking' ? event.ranking.items : []).toHaveLength(20);
  });

  it('marks what a lookup left out: unlisted balances, a vesting balance, NFTs, older transactions', () => {
    const balance = { asset_id: 'ugnot', symbol: 'GNOT', amount: '1', decimals: 6, vesting: { end_time: '2027-01-01T00:00:00Z' } };

    expect(draw('get_balance', { assets: [balance, { ...balance, asset_id: GNS, vesting: null }], complete: false })).toMatchObject({
      partial: true,
      assets: [{ vesting: { endTime: '2027-01-01T00:00:00Z' } }, { vesting: undefined }],
    });
    expect(draw('get_balance', { assets: [balance], complete: true })).toMatchObject({ partial: undefined });
    expect(draw('get_nfts', { collections: [{ token_key: 'k', path: 'p', nft_ids: ['1'], ids_complete: false }], complete: true })).toMatchObject({ partial: true });
    expect(draw('get_nfts', { collections: [{ token_key: 'k', path: 'p', nft_ids: ['1'], ids_complete: true }], complete: true })).toMatchObject({ partial: undefined });
    expect(draw('list_transactions', { items: [{ hash: HASH, calls: [] }], next_cursor: 'abc' })).toMatchObject({ partial: true });
    expect(draw('list_transactions', { items: [{ hash: HASH, calls: [] }], next_cursor: null })).toMatchObject({ partial: undefined });
    expect(draw('list_transfers', { items: [{ hash: HASH, transfers: [{ direction: 'in', amount: { denom: 'ugnot', value: '1' } }] }], has_next: false, truncated: true })).toMatchObject({ partial: true });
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

const WUGNOT = 'gno.land/r/gnoland/wugnot';
const GNS_PATH = 'gno.land/r/gnoswap/gns';
const LIMIT = 'gno.land/r/gnoswap/order/limit';
const DCA = 'gno.land/r/gnoswap/order/dca';
const POOL = `${WUGNOT}:${GNS_PATH}:3000`;
const TX = 'AB'.repeat(32);

const LIMIT_ORDER = {
  kind: 'limit',
  order_id: '12',
  package_path: LIMIT,
  owner: ACCOUNT,
  status: 'PARTIALLY_FILLED',
  token_in: WUGNOT,
  token_out: GNS_PATH,
  base_token: '',
  making_amount: '10000000',
  taking_amount: '20000000',
  slippage_bps: 50,
  execution_fee_rate: 15,
  filled_input: '2000000',
  remaining_input: '8000000',
  refunded_input: '0',
  user_output: '3900000',
  created_at: 1740000000,
  created_tx_hash: TX,
  closed_at: null,
  closed_tx_hash: null,
  expires_at: 1740086400,
  cumulative_execution_fee: '5850',
};

const DCA_ORDER = {
  kind: 'dca',
  order_id: '11',
  package_path: DCA,
  owner: ACCOUNT,
  status: 'ACTIVE',
  input_token: WUGNOT,
  output_token: GNS_PATH,
  interval: 3600,
  slot_offset: 60,
  group_id: `${WUGNOT}:${GNS_PATH}:3600:60`,
  amount_per_execution: '1000000',
  execution_count: 10,
  deposit_amount: '10000000',
  executed_count: 2,
  remaining_count: 8,
  sold_amount: '2000000',
  purchased_amount: '3900000',
  remaining_amount: '8000000',
  claimed_amount: '1900000',
  claimable_amount: '2000000',
  next_execution_at: 1740003600,
  created_at: 1740000000,
  created_tx_hash: TX,
  closed_at: null,
  closed_tx_hash: null,
  refunded_amount: '0',
  reference_amount_out: '18000000',
  reference_purchased_amount: '3600000',
  return_rate: '8.333333333333333333',
  force_cancelled: false,
  execution_fee_rate: 15,
  execution_fee_amount: '5850',
  claimed_execution_fee_amount: '2850',
  pool_path: POOL,
  market_price: '1.99',
};

const POSITION = {
  lp_token_id: '7',
  pool_path: POOL,
  owner: ACCOUNT,
  liquidity: '123456789',
  token_a_balance: '5000000',
  token_b_balance: '9000000',
  usd_value: '41.25',
  staked_usd: '0',
  total_claimed_usd: '1.5',
  unclaimed_fee_a_amount: '1200',
  unclaimed_fee_b_amount: '0',
  unclaimed_fee_a_usd: '0.01',
  unclaimed_fee_b_usd: null,
  apr: '12.3456',
  tick_lower: -600,
  tick_upper: 1200,
  closed: false,
  staked: true,
  staked_at: '2026-01-02T03:04:05Z',
  rewards: [],
  claimed_rewards: [],
};

const USD = { swap_fee: '1.5', internal_reward: '2', external_reward: '0', total: '3.5' };

const POOL_ITEM = {
  token_a: { path: WUGNOT, symbol: 'WUGNOT', decimals: 6 },
  token_b: { path: GNS_PATH, symbol: 'GNS', decimals: 6 },
  pool_path: POOL,
  fee: '3000',
  fee_percent: '0.3',
  liquidity: '1000',
  price: '1.99',
  current_tick: -12,
  tvl: '1234567.89',
  volume_24h: '5000',
  fee_usd_24h: '15',
  total_apr: '24.5',
  staking_apr: null,
  incentivized: true,
};

describe('toToolResultEvent for GnoSwap lookups', () => {
  it('draws a page of limit orders with the address and total the server reports', () => {
    expect(draw('list_account_orders', {
      kind: 'limit',
      address: OTHER,
      status: 'active',
      size: 10,
      items: [LIMIT_ORDER],
      page_info: { current_page: 1, total_items: 14, total_pages: 2 },
    })).toEqual({
      type: 'orders',
      address: OTHER,
      orderKind: 'limit',
      status: 'active',
      total: 14,
      orders: [{
        kind: 'limit',
        orderId: '12',
        packagePath: LIMIT,
        status: 'PARTIALLY_FILLED',
        createdAt: 1740000000,
        tokenIn: WUGNOT,
        tokenOut: GNS_PATH,
        makingAmount: '10000000',
        takingAmount: '20000000',
        filledInput: '2000000',
        remainingInput: '8000000',
        userOutput: '3900000',
        expiresAt: 1740086400,
      }],
    });
  });

  it('draws DCA orders and one order looked up by id, with the same shape as a list item', () => {
    const dca = {
      kind: 'dca',
      orderId: '11',
      packagePath: DCA,
      status: 'ACTIVE',
      tokenIn: WUGNOT,
      tokenOut: GNS_PATH,
      interval: 3600,
      amountPerExecution: '1000000',
      executionCount: 10,
      executedCount: 2,
      soldAmount: '2000000',
      purchasedAmount: '3900000',
      claimableAmount: '2000000',
      nextExecutionAt: 1740003600,
      returnRate: '8.333333333333333333',
      createdAt: 1740000000,
    };

    expect(draw('get_order', DCA_ORDER)).toEqual({ type: 'order', order: dca });
    expect(draw('list_account_orders', { kind: 'dca', address: ACCOUNT, status: 'past', items: [DCA_ORDER], page_info: { current_page: 1, total_items: 1, total_pages: 1 } })).toEqual({
      type: 'orders',
      address: ACCOUNT,
      orderKind: 'dca',
      status: 'past',
      total: 1,
      orders: [dca],
    });
  });

  it('drops an order that is not what the list says it is, and any list without a usable order', () => {
    const page = (items: unknown[], extra: object = {}) => ({ kind: 'limit', address: ACCOUNT, status: 'active', items, page_info: { current_page: 1, total_items: items.length, total_pages: 1 }, ...extra });

    expect(draw('list_account_orders', page([DCA_ORDER]))).toBeNull();
    expect(draw('list_account_orders', page([{ ...LIMIT_ORDER, making_amount: '-1' }, { ...LIMIT_ORDER, order_id: 'x' }, { ...LIMIT_ORDER, status: 'weird status' }, { ...LIMIT_ORDER, token_in: undefined }, null]))).toBeNull();
    expect(draw('list_account_orders', page([{ ...LIMIT_ORDER, order_id: 'x' }, LIMIT_ORDER]))).toMatchObject({ orders: [{ orderId: '12' }] });
    expect(draw('list_account_orders', page([LIMIT_ORDER], { status: 'all' }))).toBeNull();
    expect(draw('list_account_orders', page([LIMIT_ORDER], { kind: 'swap' }))).toBeNull();
    expect(draw('list_account_orders', page([]))).toBeNull();
    expect(draw('get_order', { ...DCA_ORDER, interval: '3600' })).toBeNull();
    expect(draw('get_order', { ...LIMIT_ORDER, kind: 'other' })).toBeNull();
  });

  it('falls back to the wallet address when the page names none, and never to a total below what is drawn', () => {
    expect(draw('list_account_orders', { kind: 'limit', status: 'active', items: [LIMIT_ORDER, { ...LIMIT_ORDER, order_id: '13' }], page_info: { total_items: 1 } })).toMatchObject({ address: ACCOUNT, total: 2 });
  });

  it('draws limit order fills and a reference price', () => {
    expect(draw('list_limit_order_fills', {
      order_id: '12',
      package_path: LIMIT,
      size: 10,
      items: [
        { tx_hash: TX, amount_in: '2000000', user_output: '3900000', execution_fee: '5850', block_height: 123456, block_time: 1740003600 },
        { tx_hash: TX, amount_in: 'x', user_output: '1', execution_fee: '0', block_height: 1, block_time: 1 },
      ],
      page_info: { current_page: 1, total_items: 3, total_pages: 1 },
    })).toEqual({ type: 'order-fills', orderId: '12', packagePath: LIMIT, total: 3, fills: [{ txHash: TX, amountIn: '2000000', userOutput: '3900000', blockTime: 1740003600 }] });
    expect(draw('list_limit_order_fills', { order_id: '12', package_path: LIMIT, items: [], page_info: {} })).toBeNull();
    expect(draw('get_order_reference_price', {
      chain_id: 'gnoland-1',
      kind: 'dca',
      token_in: WUGNOT,
      token_out: GNS_PATH,
      price: { output_per_input: '1.99', pool_path: POOL, updated_block_height: 5, updated_block_time: 1740003600 },
    })).toEqual({ type: 'reference-price', orderKind: 'dca', tokenIn: WUGNOT, tokenOut: GNS_PATH, price: { outputPerInput: '1.99', poolPath: POOL, updatedAt: 1740003600 } });
    expect(draw('get_order_reference_price', { kind: 'dca', token_in: WUGNOT, token_out: GNS_PATH, price: null })).toBeNull();
    expect(draw('get_order_reference_price', { kind: 'dca', token_in: WUGNOT, token_out: GNS_PATH, price: { output_per_input: '1e5' } })).toBeNull();
  });

  it('draws LP positions with the tokens of the pool path and the fee tier', () => {
    const expected = {
      id: '7',
      poolPath: POOL,
      tokenA: WUGNOT,
      tokenB: GNS_PATH,
      fee: 3000,
      balanceA: '5000000',
      balanceB: '9000000',
      usdValue: '41.25',
      stakedUsd: '0',
      unclaimedFeeA: '1200',
      unclaimedFeeB: '0',
      unclaimedFeeUsdA: '0.01',
      unclaimedFeeUsdB: undefined,
      apr: '12.3456',
      tickLower: -600,
      tickUpper: 1200,
      closed: false,
      staked: true,
    };

    expect(draw('list_account_positions', { chain_id: 'gnoland-1', address: ACCOUNT, pool_path: null, with_closed: true, staked: null, page: 1, limit: 20, total_count: 25, has_more: true, next_page: 2, positions: [POSITION] }))
      .toEqual({ type: 'positions', address: ACCOUNT, total: 25, positions: [expected] });
    expect(draw('get_position', { chain_id: 'gnoland-1', address: ACCOUNT, position: POSITION, rewards: null })).toEqual({ type: 'position', address: ACCOUNT, position: expected, rewards: undefined });
    expect(draw('get_position', {
      address: ACCOUNT,
      position: POSITION,
      rewards: [{ pool_path: POOL, lp_token_id: '7', incentive_id: '1', reward_type: 'INTERNAL', reward_token_path: GNS_PATH, total_reward_token_amount: '9', claimable_reward_token_amount: '4', accumulated_reward_token_amount: '5', block_height: 1, block_timestamp: 2 }, { reward_token_path: GNS_PATH }],
    })).toMatchObject({ rewards: [{ tokenPath: GNS_PATH, claimable: '4' }] });
  });

  it('drops positions with a pool path, ticks or flags that do not fit', () => {
    const page = (positions: unknown[]) => ({ address: ACCOUNT, total_count: positions.length, positions });

    expect(draw('list_account_positions', page([{ ...POSITION, pool_path: `${WUGNOT}:${GNS_PATH}` }, { ...POSITION, pool_path: `a:b:3000:4` }, { ...POSITION, tick_lower: 1.5 }, { ...POSITION, closed: 'no' }, { ...POSITION, lp_token_id: 'seven' }, 7]))).toBeNull();
    expect(draw('list_account_positions', page([{ ...POSITION, usd_value: 'lots', apr: null }]))).toMatchObject({ positions: [{ id: '7', usdValue: undefined, apr: undefined }] });
    expect(draw('get_position', { address: ACCOUNT, position: null })).toBeNull();
  });

  it('draws the USD reward totals and nothing without both of them', () => {
    expect(draw('get_account_position_reward_summary', {
      chain_id: 'gnoland-1',
      address: ACCOUNT,
      pool_path: null,
      position_id: '7',
      claimed: { swap_fee: [], internal_reward: [], external_reward: [] },
      claimable: { swap_fee: [{ token_path: WUGNOT, amount: '1', usd_value: '1.5' }], internal_reward: [], external_reward: [] },
      total_usd: { claimed: { ...USD, total: '10' }, claimable: USD },
      positions_with_swap_fee: ['7'],
      positions_with_staking_reward: ['7', '8'],
    })).toEqual({
      type: 'reward-summary',
      address: ACCOUNT,
      poolPath: undefined,
      positionId: '7',
      summary: {
        claimed: { swapFee: '1.5', internalReward: '2', externalReward: '0', total: '10' },
        claimable: { swapFee: '1.5', internalReward: '2', externalReward: '0', total: '3.5' },
        swapFeePositions: 1,
        stakingPositions: 2,
      },
    });
    expect(draw('get_account_position_reward_summary', { address: ACCOUNT, total_usd: { claimed: USD } })).toBeNull();
    expect(draw('get_account_position_reward_summary', { address: ACCOUNT, total_usd: { claimed: USD, claimable: { ...USD, total: 'many' } } })).toBeNull();
  });

  it('draws pools with the symbols and decimals the lookup carries', () => {
    expect(draw('list_pools', { chain_id: 'gnoland-1', token_a: GNS_PATH, token_b: WUGNOT, page: 1, limit: 100, next_page: null, pools: [POOL_ITEM, { ...POOL_ITEM, token_a: { path: WUGNOT, symbol: 'WUGNOT', decimals: 300 } }, 'x'] })).toEqual({
      type: 'pools',
      tokenA: GNS_PATH,
      tokenB: WUGNOT,
      pools: [{
        poolPath: POOL,
        tokenA: { path: WUGNOT, symbol: 'WUGNOT', decimals: 6 },
        tokenB: { path: GNS_PATH, symbol: 'GNS', decimals: 6 },
        feePercent: '0.3',
        tvl: '1234567.89',
        volume24h: '5000',
        feeUsd24h: '15',
        totalApr: '24.5',
        stakingApr: undefined,
        incentivized: true,
        currentTick: -12,
      }],
    });
    expect(draw('list_pools', { token_a: GNS_PATH, token_b: WUGNOT, pools: [] })).toBeNull();
  });

  it('draws nothing for a failure envelope or a result of another shape', () => {
    for (const name of ['list_account_orders', 'get_order', 'list_limit_order_fills', 'get_order_reference_price', 'list_account_positions', 'get_position', 'get_account_position_reward_summary', 'list_pools']) {
      expect(draw(name, { error: 'lookup_unavailable' })).toBeNull();
      expect(draw(name, { error: 'invalid_lp_input', items: [LIMIT_ORDER], positions: [POSITION] })).toBeNull();
      expect(draw(name, {})).toBeNull();
      expect(draw(name, [])).toBeNull();
      expect(toToolResultEvent(name, 'not json', ACCOUNT)).toBeNull();
    }

    expect(isToolFailure('{"error":"invalid_order_input"}')).toBe(true);
  });
});

describe('cardKey and mergeCard for GnoSwap lookups', () => {
  const orders = (ids: string[], total: number, status: 'active' | 'past' = 'active'): AiCardEvent => ({
    type: 'orders',
    address: ACCOUNT,
    orderKind: 'limit',
    status,
    total,
    orders: ids.map(orderId => ({ kind: 'limit', orderId, packagePath: LIMIT, status: 'OPEN', tokenIn: WUGNOT, tokenOut: GNS_PATH, makingAmount: '1', takingAmount: '1', filledInput: '0', remainingInput: '1' })),
  });

  it('keeps lookups about different targets of one reply apart and joins the pages of one', () => {
    expect(cardKey('r', orders(['1'], 1))).toBe(cardKey('r', orders(['2'], 1)));
    expect(cardKey('r', orders(['1'], 1))).not.toBe(cardKey('r', orders(['1'], 1, 'past')));
    expect(cardKey('r', orders(['1'], 1))).not.toBe(cardKey('s', orders(['1'], 1)));

    const merged = mergeCard(orders(['1', '2'], 3), orders(['2', '3'], 3));

    expect(merged).toMatchObject({ total: 3, orders: [{ orderId: '1' }, { orderId: '2' }, { orderId: '3' }] });
  });

  it('keys positions and orders by their own identity, and keeps the rewards a later lookup left out', () => {
    const detail = draw('get_position', { address: ACCOUNT, position: POSITION, rewards: [{ reward_token_path: GNS_PATH, claimable_reward_token_amount: '4' }] }) as AiCardEvent;
    const plain = draw('get_position', { address: ACCOUNT, position: POSITION, rewards: null }) as AiCardEvent;
    const other = draw('get_position', { address: ACCOUNT, position: { ...POSITION, lp_token_id: '8' } }) as AiCardEvent;

    expect(cardKey('r', detail)).toBe(cardKey('r', plain));
    expect(cardKey('r', detail)).not.toBe(cardKey('r', other));
    expect(mergeCard(detail, plain)).toMatchObject({ rewards: [{ claimable: '4' }] });
    expect(cardKey('r', draw('get_order', LIMIT_ORDER) as AiCardEvent)).toBe(`r:order:${LIMIT}:12`);
  });
});
