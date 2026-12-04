import { OnblocApiClient } from '../../../src/infrastructure/http/onbloc-api.client';
import { EXPLORE_ROW_LIMIT, ExploreService, toExploreCollection } from '../../../src/services/explore.service';
import { FakeHttpClient } from '../../helpers/fake-http';
import { COSMOS_NETWORK, GNO_NETWORK } from '../../helpers/service-fakes';

const API = GNO_NETWORK.apiUrl as string;

describe('ExploreService', () => {
  let http: FakeHttpClient;
  let service: ExploreService;

  beforeEach(() => {
    http = new FakeHttpClient();
    service = new ExploreService(new OnblocApiClient(http));
  });

  it('is limited to Gno networks with an API', () => {
    expect(service.isSupported(GNO_NETWORK)).toBe(true);
    expect(service.isSupported({ ...GNO_NETWORK, apiUrl: undefined })).toBe(false);
    expect(service.isSupported(COSMOS_NETWORK)).toBe(false);
  });

  it('maps the newest tokens and the most active ones to registry keys', async () => {
    http.on(`${API}/v1/tokens?sort=createdAt&order=desc&limit=${EXPLORE_ROW_LIMIT}`, {
      data: { items: [{ tokenId: 'gno.land/r/demo/foo.FOO', path: 'gno.land/r/demo/foo', name: 'Foo', symbol: 'FOO', decimals: 6, logoUrl: null, createdAt: '2026-11-18T15:02:02Z', holders: 2 }] },
    });
    http.on(`${API}/v1/stats/summary/tokens`, {
      data: { data: { mostActive: [{ tokenId: 'gno.land/r/gnoswap/gns.GNS.0000000', packagePath: 'gno.land/r/gnoswap/gns', name: 'Gnoswap', symbol: 'GNS', logoUrl: 'https://x/gns.svg', transfers24h: 119, deltaPct: 15.5 }] } },
    });

    await expect(service.getTokenHighlights(GNO_NETWORK)).resolves.toEqual({
      newlyAdded: [{ id: 'gno.land/r/demo/foo.FOO', packagePath: 'gno.land/r/demo/foo', name: 'Foo', symbol: 'FOO', imageUrl: undefined, createdAt: '2026-11-18T15:02:02Z' }],
      mostActive: [{ id: 'gno.land/r/gnoswap/gns.GNS', packagePath: 'gno.land/r/gnoswap/gns', name: 'Gnoswap', symbol: 'GNS', imageUrl: 'https://x/gns.svg', transfers24h: 119, deltaPct: 15.5 }],
    });
  });

  it('maps the NFT summary and tolerates missing lists', async () => {
    http.on(`${API}/v1/stats/summary/nft-collections`, {
      data: { data: { justMinted: [{ tokenId: 'gno.land/r/gnoswap/gnft.GNFT.0000000', packagePath: 'gno.land/r/gnoswap/gnft', collectionName: 'GNOSWAP NFT', nftId: '1549', mintedAt: '2026-11-29T08:58:52Z' }] } },
    });

    await expect(service.getNftHighlights(GNO_NETWORK)).resolves.toEqual({
      justMinted: [{ collectionId: 'gno.land/r/gnoswap/gnft.GNFT.0000000', packagePath: 'gno.land/r/gnoswap/gnft', collectionName: 'GNOSWAP NFT', nftId: '1549', mintedAt: '2026-11-29T08:58:52Z' }],
      rising: [],
    });
  });

  it('reads token metadata from the API and treats an unknown token as missing', async () => {
    const key = 'gno.land/r/demo/foo.FOO';

    http.on(`${API}/v1/tokens/${encodeURIComponent(key)}`, {
      data: { data: { tokenId: `${key}.0000000`, path: 'gno.land/r/demo/foo', name: 'Foo', symbol: 'FOO', decimals: 4, logoUrl: null } },
    });

    await expect(service.getToken(GNO_NETWORK, key)).resolves.toMatchObject({ id: key, pkgPath: 'gno.land/r/demo/foo', decimals: 4, isNative: false, networkId: GNO_NETWORK.id });
    await expect(service.getToken(GNO_NETWORK, 'gno.land/r/demo/none.NONE')).resolves.toBeNull();
  });

  it('pages through every item of a collection with its owner', async () => {
    const collection = toExploreCollection('gno.land/r/gnoswap/gnft.GNFT.0000000', 'gno.land/r/gnoswap/gnft', 'GNOSWAP NFT');
    const base = `${API}/v1/nft-collections/${encodeURIComponent(collection.id)}/items?limit=50`;

    http.on(`${base}&page=1`, { data: { items: [{ tokenId: collection.id, packagePath: collection.packagePath, nftId: '2', ownerAddress: 'g1a' }], page: { hasNext: true } } });
    http.on(`${base}&page=2`, { data: { items: [], page: { hasNext: false } } });

    expect(collection.symbol).toBe('GNFT');
    await expect(service.getCollectionItems(GNO_NETWORK, collection)).resolves.toEqual({
      items: [{ collectionId: collection.id, packagePath: collection.packagePath, nftId: '2', name: 'GNOSWAP NFT', symbol: 'GNFT', ownerAddress: 'g1a' }],
      cursor: '2',
      hasNext: true,
    });
    await expect(service.getCollectionItems(GNO_NETWORK, collection, '2')).resolves.toEqual({ items: [], cursor: null, hasNext: false });
  });
});
