import { toBase64 } from '@cosmjs/encoding';

import { Token } from '../../../../../src/domain/token';
import { OnblocApiClient } from '../../../../../src/infrastructure/http/onbloc-api.client';
import { GnoAssetRepository } from '../../../../../src/repositories/chain/gno/gno-asset.repository';
import { GnoGrc20Registry } from '../../../../../src/repositories/chain/gno/gno-grc20-registry';
import { GnoTokenResourceRepository } from '../../../../../src/repositories/chain/gno/gno-token-resource.repository';
import * as resources from '../../../../../src/resources';
import { BUILT_IN_NETWORKS, getNativeTokenFor } from '../../../../../src/resources';
import { createFakeGnoProvider } from '../../../../helpers/fake-gno-provider';
import { FakeHttpClient } from '../../../../helpers/fake-http';

const network = BUILT_IN_NETWORKS[0];
const API = network.apiUrl!;
const BASE = 'https://res.example';
const ADDRESS = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const FOO = 'gno.land/r/demo/foo.FOO';
const native = getNativeTokenFor(network);
const fooToken: Token = { id: FOO, networkId: network.id, family: 'gno', type: 'grc20', name: 'Foo', symbol: 'FOO', decimals: 6, pkgPath: 'gno.land/r/demo/foo', isNative: false };

const asset = (overrides: Record<string, unknown> = {}) => ({
  address: ADDRESS,
  amount: '5',
  decimals: 6,
  logoUrl: null,
  name: 'Foo',
  packagePath: 'gno.land/r/demo/foo',
  symbol: 'FOO',
  tokenType: 'GRC20',
  tokenId: `${FOO}.0000001`,
  tokenKey: FOO,
  ...overrides,
});

const setup = () => {
  const gno = createFakeGnoProvider();
  const http = new FakeHttpClient();
  const repository = new GnoAssetRepository(
    gno.factory,
    new GnoTokenResourceRepository(http, BASE),
    new GnoGrc20Registry(gno.factory),
    new OnblocApiClient(http),
  );

  return { gno, http, repository };
};

const withCurated = (http: FakeHttpClient, items: unknown[]) => http.on(`${BASE}/grc20/${network.id}.json`, items);

describe('GnoAssetRepository', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is the gno family and lists curated tokens', async () => {
    const { repository, http } = setup();

    withCurated(http, [{ name: 'Curated Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo' }]);
    expect(repository.family).toBe('gno');
    expect((await repository.getCuratedTokens(network)).map(token => token.id)).toEqual(['ugnot', FOO]);
  });

  describe('findToken', () => {
    it('returns the native token without a query', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => {
        throw new Error('should not query');
      };

      await expect(repository.findToken('ugnot', network)).resolves.toEqual(native);
    });

    it('returns null for keys that are not registry keys', async () => {
      await expect(setup().repository.findToken('gno.land/r/demo/foo', network)).resolves.toBeNull();
    });

    it('returns null when the registry does not know the token', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => '("" string)\n("" string)\n(0 int)';
      await expect(repository.findToken(FOO, network)).resolves.toBeNull();
    });

    it('overlays curated metadata on the on-chain token', async () => {
      const { repository, gno, http } = setup();

      gno.state.evaluate = () => '("Chain Foo" string)\n("FOO" string)\n(6 int)';
      withCurated(http, [{ name: 'Curated Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo', image: '/foo.svg' }]);
      await expect(repository.findToken(FOO, network)).resolves.toMatchObject({ id: FOO, name: 'Curated Foo', imageUrl: `${BASE}/foo.svg` });
    });

    it('keeps on-chain metadata for uncurated tokens', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => '("Chain Foo" string)\n("FOO" string)\n(18 int)';
      await expect(repository.findToken(FOO, network)).resolves.toEqual({ ...fooToken, name: 'Chain Foo', decimals: 18 });
    });

    it('findChainToken returns the registry metadata without the curated overlay', async () => {
      const { repository, gno, http } = setup();

      gno.state.evaluate = () => '("Chain Foo" string)\n("FOO" string)\n(8 int)';
      withCurated(http, [{ name: 'Curated Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo', image: '/foo.svg' }]);
      await expect(repository.findChainToken(FOO, network)).resolves.toEqual({ ...fooToken, name: 'Chain Foo', decimals: 8 });
      await expect(repository.findToken(FOO, network)).resolves.toMatchObject({ name: 'Curated Foo', decimals: 6 });
    });
  });

  describe('searchRegistry', () => {
    it('returns a page of overlaid tokens with the total', async () => {
      const { repository, gno, http } = setup();

      withCurated(http, [{ name: 'Curated Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo' }]);
      gno.state.evaluate = (_, expression) => (expression.includes('IterateByOffset')
        ? `(2 int)\n("${FOO},gno.land/r/demo/bar.BAR," string)`
        : '("Foo" string)\n("FOO" string)\n(6 int)\n("Bar" string)\n("BAR" string)\n(2 int)');
      const page = await repository.searchRegistry(network, 0, 10);

      expect(page.total).toBe(2);
      expect(page.tokens.map(token => [token.id, token.name])).toEqual([[FOO, 'Curated Foo'], ['gno.land/r/demo/bar.BAR', 'Bar']]);
    });

    it('returns an empty page past the end', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => '(2 int)\n("" string)';
      await expect(repository.searchRegistry(network, 10, 10)).resolves.toEqual({ tokens: [], total: 2 });
    });
  });

  describe('discoverHeldTokens', () => {
    it('discovers nothing without an API', async () => {
      const { repository, http } = setup();

      await expect(repository.discoverHeldTokens(ADDRESS, { ...network, apiUrl: undefined })).resolves.toEqual([]);
      expect(http.calls).toHaveLength(0);
    });

    it('maps GRC20 assets, overlays curated data and drops unusable ids', async () => {
      const { repository, http } = setup();

      withCurated(http, [{ name: 'Curated Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo' }]);
      http.on(`${API}/v1/accounts/${ADDRESS}`, {
        data: {
          assets: [
            asset(),
            asset({ tokenType: 'grc20', tokenKey: undefined, tokenId: 'gno.land/r/demo/bar.BAR.0000003', packagePath: '', name: 'Bar', symbol: 'BAR', decimals: 0, logoUrl: 'https://img/bar.png' }),
            asset({ tokenType: 'NATIVE', tokenKey: undefined, tokenId: 'ugnot' }),
            asset({ tokenKey: undefined, tokenId: 'garbage' }),
          ],
        },
      });
      const tokens = await repository.discoverHeldTokens(ADDRESS, network);

      expect(tokens).toEqual([
        { ...fooToken, name: 'Curated Foo', imageUrl: undefined, description: undefined, websiteUrl: undefined },
        {
          id: 'gno.land/r/demo/bar.BAR',
          networkId: network.id,
          family: 'gno',
          type: 'grc20',
          name: 'Bar',
          symbol: 'BAR',
          decimals: 0,
          pkgPath: 'gno.land/r/demo/bar',
          imageUrl: 'https://img/bar.png',
          isNative: false,
        },
      ]);
    });

    it('handles an empty asset list', async () => {
      const { repository, http } = setup();

      http.on(`${API}/v1/accounts/${ADDRESS}`, { data: {} });
      await expect(repository.discoverHeldTokens(ADDRESS, network)).resolves.toEqual([]);
    });

    it('propagates API failures', async () => {
      await expect(setup().repository.discoverHeldTokens(ADDRESS, network)).rejects.toThrow('404');
    });
  });

  describe('getBalances', () => {
    it('returns {} without querying for no tokens', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => {
        throw new Error('should not query');
      };

      await expect(repository.getBalances(ADDRESS, [], network)).resolves.toEqual({});
    });

    it('reads native balances from JSON-encoded coin strings', async () => {
      const { repository, gno } = setup();

      gno.state.balances[ADDRESS] = '5foo,123456789012345678901234567890ugnot';
      await expect(repository.getBalances(ADDRESS, [native], network)).resolves.toEqual({ ugnot: '123456789012345678901234567890' });
    });

    it('reads bare coin strings from older nodes', async () => {
      const { repository, gno } = setup();

      (gno.provider as unknown as { abciQuery: unknown }).abciQuery = async () => ({
        response: { ResponseBase: { Data: toBase64(new TextEncoder().encode('42ugnot')) } },
      });
      await expect(repository.getBalances(ADDRESS, [native], network)).resolves.toEqual({ ugnot: '42' });
    });

    it('reports 0 for empty or missing data', async () => {
      const { repository, gno } = setup();

      await expect(repository.getBalances(ADDRESS, [native], network)).resolves.toEqual({ ugnot: '0' });
      (gno.provider as unknown as { abciQuery: unknown }).abciQuery = async () => ({ response: { ResponseBase: { Data: null } } });
      await expect(repository.getBalances(ADDRESS, [native, { ...native, id: 'uother', denom: 'uother' }], network)).resolves.toEqual({ ugnot: '0', uother: '0' });
    });

    it('reads GRC20 balances from the registry and leaves out tokens it does not know', async () => {
      const { repository, gno } = setup();
      const bar = { ...fooToken, id: 'gno.land/r/demo/bar.BAR' };

      gno.state.balances[ADDRESS] = '7ugnot';
      gno.state.evaluate = () => '(true bool)\n(99 int64)\n(false bool)\n(0 int64)';
      await expect(repository.getBalances(ADDRESS, [native, fooToken, bar], network)).resolves.toEqual({ ugnot: '7', [FOO]: '99' });
    });
  });

  it('keeps a registered token with a zero balance', async () => {
    const { repository, gno } = setup();

    gno.state.evaluate = () => '(true bool)\n(0 int64)';
    await expect(repository.getBalances(ADDRESS, [fooToken], network)).resolves.toEqual({ [FOO]: '0' });
  });

  describe('buildTransfer', () => {
    const params = { network, fromAddress: ADDRESS, toAddress: 'g1to', amount: '1000' };
    const WUGNOT = 'gno.land/r/gnoland/wugnot.wugnot';
    const wugnot: Token = { id: WUGNOT, networkId: network.id, family: 'gno', type: 'grc20', name: 'wrapped GNOT', symbol: 'wugnot', decimals: 6, pkgPath: 'gno.land/r/gnoland/wugnot', isNative: false };
    // The registry entry of FOO, as findChainToken reads it.
    const onChainFoo = (decimals = 6, symbol = 'FOO', name = 'Foo') => () => `("${name}" string)\n("${symbol}" string)\n(${decimals} int)`;
    const setupFoo = (decimals?: number) => {
      const context = setup();

      context.gno.state.evaluate = onChainFoo(decimals);
      return context;
    };
    const curatedRoute = (http: FakeHttpClient, transfer: unknown) =>
      withCurated(http, [{ name: 'Foo', symbol: 'FOO', decimals: 6, pkg_path: 'gno.land/r/demo/foo', routes: { funcs: { transfer } } }]);
    const messagesOf = async (repository: GnoAssetRepository, token: Token = fooToken) => (await repository.buildTransfer({ ...params, token })).messages;
    // FOO is not bundled; these tests give it a trusted layout.
    const trustLayout = (layout: resources.Grc20CallLayout) => jest.spyOn(resources, 'getGrc20CallLayout').mockImplementation((_, key) => (key === FOO ? layout : undefined));

    it('sends native coins with MsgSend', async () => {
      await expect(setup().repository.buildTransfer({ ...params, token: native })).resolves.toEqual({
        messages: [{ type: '/bank.MsgSend', value: { from_address: ADDRESS, to_address: 'g1to', amount: '1000ugnot' } }],
        token: native,
      });
    });

    it('calls the token realm directly with its trusted layout and a matching route', async () => {
      const { repository, http } = setupFoo();

      trustLayout('token');
      curatedRoute(http, { name: 'Transfer', args: ['$to', '$amount'] });
      await expect(repository.buildTransfer({ ...params, token: fooToken })).resolves.toEqual({
        messages: [{
          type: '/vm.m_call',
          value: { caller: ADDRESS, send: '', max_deposit: '', pkg_path: 'gno.land/r/demo/foo', func: 'Transfer', args: ['g1to', '1000'] },
        }],
        token: fooToken,
      });
    });

    it('calls the realm named by the token id, whatever pkgPath the token carries', async () => {
      const { repository, http } = setupFoo();

      trustLayout('token');
      curatedRoute(http, { name: 'Transfer', args: ['$to', '$amount'] });

      for (const pkgPath of [undefined, 'gno.land/r/evil/foo']) {
        const [message] = await messagesOf(repository, { ...fooToken, pkgPath });

        expect(message).toMatchObject({ type: '/vm.m_call', value: { pkg_path: 'gno.land/r/demo/foo', args: ['g1to', '1000'] } });
      }
    });

    it('falls back to a registry MsgRun without a route or when resources fail', async () => {
      const { repository } = setupFoo();
      const [message] = await messagesOf(repository);

      expect(message.type).toBe('/vm.m_run');
      expect(message.type === '/vm.m_run' && message.value.package.files[0].body).toContain(`grc20reg0.Transfer(0, cur, "${FOO}", address("g1to"), 1000)`);

      const failing = setupFoo();

      jest.spyOn(GnoTokenResourceRepository.prototype, 'get').mockRejectedValueOnce(new Error('offline'));
      await expect(messagesOf(failing.repository)).resolves.toMatchObject([{ type: '/vm.m_run' }]);
    });

    it('falls back to the registry for a matching route of a token without a trusted layout', async () => {
      const { repository, http } = setupFoo();

      curatedRoute(http, { name: 'Transfer', args: ['$to', '$amount'] });
      await expect(messagesOf(repository)).resolves.toMatchObject([{ type: '/vm.m_run' }]);
    });

    it('falls back to the registry when the curated route disagrees with the trusted layout', async () => {
      trustLayout('token');
      const routes = [
        { name: 'Transfer', args: ['$amount', '$to'] },
        { name: 'Transfer', args: ['$to'] },
        { name: 'Transfer', args: ['$amount'] },
        { name: 'Transfer', args: ['g1attacker', '$amount'] },
        { name: 'Transfer', args: ['$to', '999999999'] },
        { name: 'Transfer', args: ['$to', '$amount', '$to'] },
        { name: 'Approve', args: ['$to', '$amount'] },
        { name: 'Transfer', args: ['BAR', '$to', '$amount'] },
        { name: 'Transfer', args: ['0000001', '$to', '$amount'] },
      ];

      for (const route of routes) {
        const { repository, http } = setupFoo();

        curatedRoute(http, route);
        const [message] = await messagesOf(repository);

        expect(message.type).toBe('/vm.m_run');
        expect(message.type === '/vm.m_run' && message.value.package.files[0].body).toContain(`grc20reg0.Transfer(0, cur, "${FOO}", address("g1to"), 1000)`);
      }
    });

    it('passes the registry symbol first for a factory-layout token', async () => {
      const { repository, http } = setupFoo();

      trustLayout('factory');
      curatedRoute(http, { name: 'Transfer', args: ['FOO', '$to', '$amount'] });
      await expect(messagesOf(repository)).resolves.toMatchObject([{ type: '/vm.m_call', value: { func: 'Transfer', args: ['FOO', 'g1to', '1000'] } }]);
    });

    it('returns the token with the registry symbol and name for the review', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = onChainFoo(6, 'FOO2', 'Chain Foo');
      await expect(repository.buildTransfer({ ...params, token: { ...fooToken, symbol: 'FAKE', name: 'Fake' } }))
        .resolves.toMatchObject({ token: { id: FOO, symbol: 'FOO2', name: 'Chain Foo', decimals: 6 } });
    });

    it('cleans the registry labels like API labels and blocks unusable ones', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = onChainFoo(6, 'F\u202eOO', 'Chain\u200b Foo\u0007');
      await expect(repository.buildTransfer({ ...params, token: fooToken })).resolves.toMatchObject({ token: { symbol: 'FOO', name: 'Chain Foo' } });

      for (const symbol of ['F O O', 'FOOOOOOOOOOOOOOOO', '\u202e']) {
        gno.state.evaluate = onChainFoo(6, symbol);
        await expect(repository.buildTransfer({ ...params, token: fooToken })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
      }
    });

    it('blocks a token whose listed decimals differ from the chain', async () => {
      const { repository, http } = setupFoo(4);

      curatedRoute(http, { name: 'Transfer', args: ['$to', '$amount'] });
      await expect(repository.buildTransfer({ ...params, token: fooToken })).rejects.toMatchObject({
        code: 'INVALID_TOKEN',
        message: 'FOO details don’t match the chain. Sending is blocked for this token.',
      });
    });

    it('sends wugnot with the native decimals although its registry reports 0', async () => {
      const { repository, gno, http } = setup();

      gno.state.evaluate = () => '("wrapped GNOT" string)\n("wugnot" string)\n(0 int)';
      withCurated(http, [{ name: 'wrapped GNOT', symbol: 'wugnot', decimals: 6, pkg_path: 'gno.land/r/gnoland/wugnot', routes: { funcs: { transfer: { name: 'Transfer', args: ['$to', '$amount'] } } } }]);

      const gnoland = { ...network, id: 'gnoland-1' };

      await expect(repository.buildTransfer({ ...params, network: gnoland, token: { ...wugnot, networkId: 'gnoland-1' } })).resolves.toMatchObject({
        messages: [{ type: '/vm.m_call', value: { pkg_path: 'gno.land/r/gnoland/wugnot', func: 'Transfer', args: ['g1to', '1000'] } }],
        token: { id: WUGNOT, decimals: 6, symbol: 'wugnot' },
      });
      // A custom network on the same chain gets the same exception.
      await expect(repository.buildTransfer({ ...params, network: { ...gnoland, id: 'custom-1', isCustom: true }, token: wugnot })).resolves.toMatchObject({ token: { decimals: 6 } });
      // Listed with anything but the native decimals, it is blocked; on a chain without it the registry decimals apply.
      await expect(repository.buildTransfer({ ...params, network: gnoland, token: { ...wugnot, decimals: 0 } })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
      await expect(repository.buildTransfer({ ...params, network: { ...network, id: 'no-dex', chainId: 'other-1' }, token: wugnot })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    });

    it('names wugnot by its registry labels, not stale listed ones', async () => {
      const { repository, gno, http } = setup();
      const gnoland = { ...network, id: 'gnoland-1' };
      const stale = { ...wugnot, networkId: 'gnoland-1', name: 'Old Wrapped', symbol: 'OLDW' };

      gno.state.evaluate = () => '("Wrapped GNOT" string)\n("WGNOT" string)\n(0 int)';
      withCurated(http, [{ name: 'Old Wrapped', symbol: 'OLDW', decimals: 6, pkg_path: 'gno.land/r/gnoland/wugnot', routes: { funcs: { transfer: { name: 'Transfer', args: ['$to', '$amount'] } } } }]);

      await expect(repository.buildTransfer({ ...params, network: gnoland, token: stale })).resolves.toMatchObject({
        token: { id: WUGNOT, decimals: 6, symbol: 'WGNOT', name: 'Wrapped GNOT' },
      });

      // Unusable or missing registry labels block it like any other GRC20.
      for (const entry of ['("Wrapped GNOT" string)\n("W GNOT" string)\n(0 int)', '("" string)\n("" string)\n(0 int)']) {
        gno.state.evaluate = () => entry;
        await expect(repository.buildTransfer({ ...params, network: gnoland, token: stale })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
      }
    });

    it('blocks a token the registry does not know, and unparseable ids', async () => {
      const unknown = setup();

      unknown.gno.state.evaluate = () => '("" string)\n("" string)\n(0 int)';
      await expect(messagesOf(unknown.repository)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });

      const odd = setupFoo();

      jest.spyOn(GnoTokenResourceRepository.prototype, 'get').mockResolvedValue({ tokens: [], complete: true, routes: { weird: { transfer: { name: 'Transfer', args: ['$to', '$amount'] } } } });
      await expect(messagesOf(odd.repository, { ...fooToken, id: 'weird', pkgPath: undefined })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    });

    it('builds nothing when the chain check fails', async () => {
      const { repository, gno } = setup();

      gno.state.evaluate = () => {
        throw new Error('rpc down');
      };

      await expect(messagesOf(repository)).rejects.toThrow('rpc down');
    });
  });
});
