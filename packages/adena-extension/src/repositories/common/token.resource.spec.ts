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

function makeRepository(
  grc20: () => Promise<unknown>,
  network = NETWORK,
  native: () => Promise<unknown> = async (): Promise<unknown> => ({ data: NATIVE_DOCUMENT }),
): TokenRepository {
  const get = vi.fn(async (url: string) => (url.includes('/gno-native/') ? native() : grc20()));
  return new TokenRepository(
    {} as unknown as StorageManager,
    { get } as unknown as AxiosInstance,
    network,
    null,
  );
}

describe('TokenRepository gno-token-resource documents', () => {
  it('reports both documents complete when they load', async () => {
    const repository = makeRepository(async () => ({ data: GRC20_DOCUMENT }));

    const { native, grc20 } = await repository.fetchTokenMetainfos();

    expect(native.complete).toBe(true);
    expect(grc20.complete).toBe(true);
    expect(native.tokens.map(token => token.tokenId)).toEqual(['GNOT']);
    expect(grc20.tokens.map(token => token.tokenId)).toEqual(['gno.land/r/gnoswap/gns.GNS']);
  });

  it('treats a missing document (404) as a complete, empty list', async () => {
    const repository = makeRepository(() => Promise.reject(httpError(404)));

    const { grc20 } = await repository.fetchTokenMetainfos();

    expect(grc20).toEqual({ tokens: [], complete: true, received: false });
  });

  it.each<[string, () => Promise<unknown>]>([
    ['a rate limit', (): Promise<unknown> => Promise.reject(httpError(429))],
    ['a server error', (): Promise<unknown> => Promise.reject(httpError(503))],
    ['a network failure', (): Promise<unknown> => Promise.reject(new Error('Network Error'))],
    ['a body that is not a list', async (): Promise<unknown> => ({ data: { not: 'a list' } })],
  ])('reports the GRC20 document partial on %s', async (_, grc20Response) => {
    const repository = makeRepository(grc20Response);

    const { native, grc20 } = await repository.fetchTokenMetainfos();

    expect(grc20).toEqual({ tokens: [], complete: false, received: false });
    expect(native.complete).toBe(true);
  });

  it('drops a row missing its package path and reports the document partial', async () => {
    const repository = makeRepository(async () => ({
      data: [...GRC20_DOCUMENT, { name: 'Broken', symbol: 'BRK', decimals: 6, image: '' }],
    }));

    const { grc20 } = await repository.fetchTokenMetainfos();

    expect(grc20.complete).toBe(false);
    expect(grc20.received).toBe(true);
    expect(grc20.tokens.map(token => token.pkgPath)).toEqual(['gno.land/r/gnoswap/gns']);
  });

  it.each([null, '', -1, 1.5, undefined])(
    'keeps a GRC20 row whose decimals are %j without them and reports the document partial',
    async (decimals) => {
      const repository = makeRepository(async () => ({
        data: [{ ...GRC20_DOCUMENT[0], decimals }],
      }));

      const { grc20 } = await repository.fetchTokenMetainfos();

      // The curated logo and name stay; the unusable decimals do not reach the token.
      expect(grc20.complete).toBe(false);
      expect(grc20.tokens).toHaveLength(1);
      expect(grc20.tokens[0].image).toContain('/gns.svg');
      expect(grc20.tokens[0].decimals).toBeUndefined();
    },
  );

  it.each([null, '', -1, undefined])(
    'drops a native row whose decimals are %j and falls back to GNOT',
    async (decimals) => {
      const repository = makeRepository(
        async () => ({ data: GRC20_DOCUMENT }),
        NETWORK,
        async () => ({ data: [{ ...NATIVE_DOCUMENT[0], decimals }] }),
      );

      const { native } = await repository.fetchTokenMetainfos();

      expect(native.complete).toBe(false);
      expect(native.tokens.map(token => [token.denom, token.decimals])).toEqual([['ugnot', 6]]);
    },
  );

  it('stores digits-only string decimals of a native row as a number', async () => {
    const repository = makeRepository(
      async () => ({ data: GRC20_DOCUMENT }),
      NETWORK,
      async () => ({ data: [{ ...NATIVE_DOCUMENT[0], decimals: '6' }] }),
    );

    const { native } = await repository.fetchTokenMetainfos();

    expect(native.complete).toBe(true);
    expect(native.tokens[0].decimals).toBe(6);
  });

  it('stores digits-only string decimals as a number', async () => {
    const repository = makeRepository(async () => ({
      data: [{ ...GRC20_DOCUMENT[0], decimals: '6' }],
    }));

    const { grc20 } = await repository.fetchTokenMetainfos();

    expect(grc20.complete).toBe(true);
    expect(grc20.tokens[0].decimals).toBe(6);
  });

  it('drops a native row missing its denom and falls back to GNOT when none is left', async () => {
    const repository = makeRepository(
      async () => ({ data: GRC20_DOCUMENT }),
      NETWORK,
      async () => ({ data: [{ name: 'Broken', symbol: 'BRK', decimals: 6, image: '' }] }),
    );

    const { native } = await repository.fetchTokenMetainfos();

    expect(native.complete).toBe(false);
    expect(native.tokens.map(token => token.denom)).toEqual(['ugnot']);
  });

  it('returns empty, complete documents before a network is set', async () => {
    const repository = makeRepository(async () => ({ data: GRC20_DOCUMENT }), {
      ...NETWORK,
      networkId: '',
    });

    const empty = { tokens: [], complete: true, received: false };
    expect(await repository.fetchTokenMetainfos()).toEqual({ native: empty, grc20: empty });
  });
});
