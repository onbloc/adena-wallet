import { StorageManager } from '@common/storage/storage-manager';
import { NetworkMetainfo } from '@types';
import { AxiosError, AxiosHeaders, AxiosInstance } from 'axios';

import { TokenRepository } from './token';

const NETWORK = {
  id: 'gnoland-1',
  chainId: 'gnoland-1',
  networkId: 'gnoland-1',
  addressPrefix: 'g',
  rpcUrl: 'https://rpc.example',
  indexerUrl: '',
  apiUrl: '',
} as NetworkMetainfo;

const NATIVE_DOCUMENT = [
  { name: 'Gno.land', symbol: 'GNOT', denom: 'ugnot', decimals: 6, image: '/ugnot.svg' },
];

const GRC20_DOCUMENT = [
  {
    name: 'GnoSwap',
    symbol: 'GNS',
    pkg_path: 'gno.land/r/gnoswap/gns',
    decimals: 6,
    image: '/gns.svg',
  },
];

function httpError(status: number): AxiosError {
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST', undefined, {}, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: null,
  });
}

function makeRepository(grc20: () => Promise<unknown>, network = NETWORK): TokenRepository {
  const get = vi.fn(async (url: string) => {
    if (url.includes('/gno-native/')) {
      return { data: NATIVE_DOCUMENT };
    }
    return grc20();
  });
  return new TokenRepository(
    {} as unknown as StorageManager,
    { get } as unknown as AxiosInstance,
    network,
    null,
  );
}

describe('TokenRepository gno-token-resource documents', () => {
  it('reports a complete read when both documents load', async () => {
    const repository = makeRepository(async () => ({ data: GRC20_DOCUMENT }));

    const { tokenMetainfos, complete } = await repository.fetchTokenMetainfos();

    expect(complete).toBe(true);
    expect(tokenMetainfos.map(token => token.tokenId)).toEqual([
      'GNOT',
      'gno.land/r/gnoswap/gns.GNS',
    ]);
  });

  it('treats a missing document (404) as a complete, empty list', async () => {
    const repository = makeRepository(() => Promise.reject(httpError(404)));

    const { tokenMetainfos, complete } = await repository.fetchTokenMetainfos();

    expect(complete).toBe(true);
    expect(tokenMetainfos.map(token => token.tokenId)).toEqual(['GNOT']);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a rate limit', (): Promise<unknown> => Promise.reject(httpError(429))],
    ['a server error', (): Promise<unknown> => Promise.reject(httpError(503))],
    ['a network failure', (): Promise<unknown> => Promise.reject(new Error('Network Error'))],
    ['a malformed body', async (): Promise<unknown> => ({ data: { not: 'a list' } })],
  ])('reports a partial read on %s', async (_, grc20) => {
    const repository = makeRepository(grc20);

    const { tokenMetainfos, complete } = await repository.fetchTokenMetainfos();

    expect(complete).toBe(false);
    expect(tokenMetainfos.map(token => token.tokenId)).toEqual(['GNOT']);
  });

  it('returns an empty, complete read before a network is set', async () => {
    const repository = makeRepository(async () => ({ data: GRC20_DOCUMENT }), {
      ...NETWORK,
      networkId: '',
    });

    expect(await repository.fetchTokenMetainfos()).toEqual({ tokenMetainfos: [], complete: true });
  });
});
