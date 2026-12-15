import { OnblocApiClient, TransactionHistoryItem } from '../../../../../../src/infrastructure/http/onbloc-api.client';
import { GnoHistoryRepository } from '../../../../../../src/repositories/chain/gno/history/gno-history.repository';
import { BUILT_IN_NETWORKS } from '../../../../../../src/resources';
import swapDetail from '../../../../../fixtures/gnoswap/tx-detail-swap.gnoland-1.json';
import swapListItem from '../../../../../fixtures/gnoswap/tx-list-swap.gnoland-1.json';
import { FakeHttpClient } from '../../../../../helpers/fake-http';

const network = BUILT_IN_NETWORKS[0];
const API = network.apiUrl!;
const ME = 'g1me';
const FOO = 'gno.land/r/demo/foo.FOO';

const item: TransactionHistoryItem = {
  amountIn: { denom: 'ugnot', value: '5' },
  amountOut: { denom: 'ugnot', value: '0' },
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
  txHash: 'ab'.repeat(32),
};

const setup = () => {
  const http = new FakeHttpClient();

  return { http, repository: new GnoHistoryRepository(new OnblocApiClient(http)) };
};

describe('GnoHistoryRepository', () => {
  it('is supported only with an API url', () => {
    const { repository } = setup();

    expect(repository.family).toBe('gno');
    expect(repository.isSupported(network)).toBe(true);
    expect(repository.isSupported({ ...network, apiUrl: undefined })).toBe(false);
    expect(repository.isSupported({ ...network, apiUrl: '' })).toBe(false);
  });

  it('returns an empty last page without an API', async () => {
    const { repository, http } = setup();

    await expect(repository.getActivities(ME, { ...network, apiUrl: undefined }, { kind: 'all' })).resolves.toEqual({ items: [], cursor: null, hasNext: false });
    expect(http.calls).toHaveLength(0);
  });

  it('maps every transaction and forwards the cursor', async () => {
    const { repository, http } = setup();

    http
      .on(`${API}/v1/accounts/${ME}/transactions`, { data: { items: [item, { ...item, toAddress: 'g1x', fromAddress: ME }], page: { hasNext: true, cursor: 'c1' } } })
      .on(`${API}/v1/accounts/${ME}/transactions?cursor=c1`, { data: { items: [], page: { hasNext: false } } });
    const first = await repository.getActivities(ME, network, { kind: 'all' });

    expect(first.items.map(activity => activity.title)).toEqual(['Received', 'Sent']);
    expect(first).toMatchObject({ cursor: 'c1', hasNext: true });
    await expect(repository.getActivities(ME, network, { kind: 'all' }, 'c1')).resolves.toEqual({ items: [], cursor: null, hasNext: false });
  });

  it('scopes native and GRC20 filters', async () => {
    const { repository, http } = setup();

    http
      .on(`${API}/v1/accounts/${ME}/native-coin/transactions`, { data: { items: [item], page: { hasNext: false, cursor: null } } })
      .on(`${API}/v1/accounts/${ME}/grc20-token/${encodeURIComponent(FOO)}/transactions`, { data: {} });

    await expect(repository.getActivities(ME, network, { kind: 'native', denom: 'ugnot' })).resolves.toMatchObject({ items: [{ type: 'TRANSFER' }], cursor: null });
    await expect(repository.getActivities(ME, network, { kind: 'grc20', tokenId: FOO, pkgPath: 'gno.land/r/demo/foo' })).resolves.toEqual({ items: [], cursor: null, hasNext: false });
  });

  it('propagates API failures', async () => {
    await expect(setup().repository.getActivities(ME, network, { kind: 'all' })).rejects.toThrow('404');
  });

  describe('swap amounts (mainnet responses)', () => {
    const SWAP_HASH = swapListItem.txHash;
    const SWAPPER = swapListItem.fromAddress;

    it('maps the list item as a swap without amounts, as the list reports 0 for both sides', async () => {
      const { http, repository } = setup();

      http.on(`${API}/v1/accounts/${SWAPPER}/transactions`, { data: { items: [swapListItem], page: { hasNext: false } } });
      const { items } = await repository.getActivities(SWAPPER, network, { kind: 'all' } as never);

      expect(items[0]).toMatchObject({ type: 'SWAP', amount: undefined, swap: undefined });
    });

    it('reads the executed amounts from the transaction detail, as the GNOT wrapped for the route', async () => {
      const { http, repository } = setup();

      http.on(`${API}/v1/transactions/${SWAP_HASH}`, swapDetail);

      expect(await repository.getSwap(SWAP_HASH, network)).toEqual({
        sent: { value: '62000000', denom: 'ugnot' },
        received: { value: '252169066', denom: 'gno.land/r/gnoswap/gns.GNS' },
      });
    });

    it('returns nothing for a transaction without a swap action or without an API', async () => {
      const { http, repository } = setup();

      http.on(`${API}/v1/transactions/${SWAP_HASH}`, { data: { data: { summary: { actions: [] } } } });

      expect(await repository.getSwap(SWAP_HASH, network)).toBeNull();
      expect(await repository.getSwap(SWAP_HASH, { ...network, apiUrl: undefined })).toBeNull();
    });

    it('reads an unwrap from the wugnot burn of a Withdraw detail', async () => {
      const { http, repository } = setup();
      const burn = { tag: 'grc20', realm: 'gno.land/p/nt/grc20/v0', type: 'burn', assets: [{ assetType: 'gno.land/r/gnoland/wugnot.wugnot.0000000', key: 'amount', value: '246993216' }] };

      http.on(`${API}/v1/transactions/${SWAP_HASH}`, { data: { data: { summary: { actions: [burn] } } } });

      expect(await repository.getSwap(SWAP_HASH, network, 'UNWRAP')).toEqual({
        sent: { value: '246993216', denom: 'gno.land/r/gnoland/wugnot.wugnot' },
        received: { value: '246993216', denom: 'ugnot' },
      });
      expect(await repository.getSwap(SWAP_HASH, network, 'SWAP')).toBeNull();
    });
  });
});
