import { fromBase64 } from '@cosmjs/encoding';

import { isAppError } from '../../../src/core/errors';
import { ManagedToken, Token, TokenSource } from '../../../src/domain/token';
import { StorageAccountRepository } from '../../../src/repositories/account.repository';
import { StorageTokenListRepository } from '../../../src/repositories/token-list.repository';
import { getDefaultTokensFor } from '../../../src/resources';
import { AccountService } from '../../../src/services/account.service';
import { KeyringSession } from '../../../src/services/keyring-session';
import { TokenService } from '../../../src/services/token.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { catchError, COSMOS_NETWORK, createFakeRegistry, fakeAddress, GNO_NETWORK, makeAccount, makeToken, networkById } from '../../helpers/service-fakes';

const setup = () => {
  const { registry, modules } = createFakeRegistry();
  const accounts = new StorageAccountRepository(new MemoryKeyValueStore());
  const accountService = new AccountService(accounts, new KeyringSession(), registry);
  const repository = new StorageTokenListRepository(new MemoryKeyValueStore());

  accounts.saveAccounts([makeAccount()]);

  return { service: new TokenService(registry, accountService, repository), repository, accounts, assets: modules.gno.assets, cosmosAssets: modules.cosmos.assets };
};

const managed = (overrides: Partial<ManagedToken> = {}): ManagedToken => ({ ...makeToken(), visible: true, source: TokenSource.CUSTOM, ...overrides });

describe('TokenService', () => {
  const account = makeAccount();
  const address = fakeAddress(fromBase64(account.publicKey), GNO_NETWORK);
  const gnot = getDefaultTokensFor(GNO_NETWORK)[0];

  describe('getHoldingsOf', () => {
    it('keeps the native coin and drops held tokens with a zero balance', async () => {
      const { service, assets } = setup();
      const foo = makeToken({ id: 'gno.land/r/demo/foo.FOO', symbol: 'FOO' });
      const bar = makeToken({ id: 'gno.land/r/demo/bar.BAR', symbol: 'BAR' });

      assets.discoverHeldTokens.mockResolvedValue([foo, bar]);
      assets.getBalances.mockResolvedValue({ [gnot.id]: '0', [foo.id]: '5', [bar.id]: '0' });

      const { tokens, balances } = await service.getHoldingsOf('g1other', GNO_NETWORK);

      expect(tokens.map(token => token.id)).toEqual([gnot.id, foo.id]);
      expect(balances[foo.id]).toBe('5');
      expect(assets.discoverHeldTokens).toHaveBeenCalledWith('g1other', GNO_NETWORK);
      expect(assets.getBalances).toHaveBeenCalledWith('g1other', [expect.objectContaining({ id: gnot.id }), foo, bar], GNO_NETWORK);
    });
  });

  it('getHoldingsOf keeps a held token whose balance is unknown', async () => {
    const { service, assets } = setup();
    const foo = makeToken({ id: 'gno.land/r/demo/foo.FOO', symbol: 'FOO' });

    assets.discoverHeldTokens.mockResolvedValue([foo]);
    assets.getBalances.mockResolvedValue({ [gnot.id]: '1' });

    const { tokens, balances } = await service.getHoldingsOf('g1other', GNO_NETWORK);

    expect(tokens.map(token => token.id)).toEqual([gnot.id, foo.id]);
    expect(balances[foo.id]).toBeUndefined();
  });

  describe('getCachedTokenList', () => {
    it('lists the network coins and the saved tokens without network calls', () => {
      const { service, repository, assets } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ ...gnot, isNative: true, visible: true }), managed({ id: 'foo' })]);

      expect(service.getCachedTokenList(account, GNO_NETWORK).map(token => token.id)).toEqual([gnot.id, 'foo']);
      expect(service.getCachedTokenList(account, COSMOS_NETWORK).map(token => token.symbol)).toEqual(['ATONE', 'PHOTON']);
      expect(assets.getCuratedTokens).not.toHaveBeenCalled();
    });
  });

  describe('getTokenList', () => {
    it('keeps a token hidden under its old sequence id hidden, without a second entry', async () => {
      const { service, repository, assets } = setup();
      const id = 'gno.land/r/demo/ponzi.PONZI';

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: `${id}.000000a`, visible: false, source: TokenSource.DISCOVERED })]);
      assets.discoverHeldTokens.mockResolvedValue([makeToken({ id })]);

      const list = await service.getTokenList(account, GNO_NETWORK);

      expect(list.filter(token => token.id.startsWith(id))).toEqual([expect.objectContaining({ id, visible: false })]);
      expect(repository.get(account.id, GNO_NETWORK.id)?.filter(token => token.id.startsWith(id))).toHaveLength(1);

      service.setVisibility(account, GNO_NETWORK, id, true);
      expect(service.getStoredToken(account, GNO_NETWORK, id)?.visible).toBe(true);
    });

    it('does not write back the list of an account removed during the refresh', async () => {
      const { service, repository, assets, accounts } = setup();
      let finish!: (tokens: Token[]) => void;

      assets.getCuratedTokens.mockReturnValue(new Promise<Token[]>((resolve) => {
        finish = resolve;
      }));
      const refreshing = service.getTokenList(account, GNO_NETWORK);

      accounts.clear();
      service.removeAccount(account.id);
      finish([]);
      await refreshing;
      expect(repository.get(account.id, GNO_NETWORK.id)).toBeUndefined();
    });

    it('keeps a visibility change made while the refresh was loading', async () => {
      const { service, repository, assets } = setup();
      const foo = managed({ id: 'foo' });
      let finish!: (tokens: Token[]) => void;

      repository.save(account.id, GNO_NETWORK.id, [foo]);
      assets.getCuratedTokens.mockReturnValue(new Promise<Token[]>((resolve) => {
        finish = resolve;
      }));
      const refreshing = service.getTokenList(account, GNO_NETWORK);

      service.setVisibility(account, GNO_NETWORK, 'foo', false);
      finish([]);
      await refreshing;
      expect(repository.get(account.id, GNO_NETWORK.id)?.find(token => token.id === 'foo')?.visible).toBe(false);
    });

    it('keeps the listing and metadata of saved tokens when the curated list is unavailable', async () => {
      const { service, repository, assets } = setup();
      const foo = managed({ id: 'foo', name: 'Foo', imageUrl: 'https://foo.svg', source: TokenSource.DISCOVERED, listed: true });

      repository.save(account.id, GNO_NETWORK.id, [foo]);
      assets.getCuratedTokens.mockRejectedValue(new Error('The token list is unavailable'));

      const listed = (await service.getTokenList(account, GNO_NETWORK)).find(token => token.id === 'foo');

      expect(listed).toMatchObject({ listed: true, name: 'Foo', imageUrl: 'https://foo.svg' });
      expect(repository.get(account.id, GNO_NETWORK.id)?.find(token => token.id === 'foo')?.listed).toBe(true);
    });

    it('always lists the network coins first, enriched by curated metadata', async () => {
      const { service, repository, assets } = setup();

      assets.getCuratedTokens.mockResolvedValue([{ ...gnot, description: 'Native coin' }]);
      const list = await service.getTokenList(account, GNO_NETWORK);

      expect(list).toEqual([{ ...gnot, description: 'Native coin', visible: true, source: 'default', listed: true }]);
      expect(repository.get(account.id, GNO_NETWORK.id)).toEqual(list);
      expect(assets.discoverHeldTokens).toHaveBeenCalledWith(address, GNO_NETWORK);
    });

    it('marks tokens found in the curated resources as listed and clears a stale flag', async () => {
      const { service, repository, assets } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'dropped', source: 'discovered', listed: true })]);
      assets.getCuratedTokens.mockResolvedValue([makeToken({ id: 'curated' })]);
      assets.discoverHeldTokens.mockResolvedValue([makeToken({ id: 'curated' }), makeToken({ id: 'spam' })]);
      const list = await service.getTokenList(account, GNO_NETWORK);

      expect(Object.fromEntries(list.map(token => [token.id, token.listed]))).toEqual({ ugnot: undefined, dropped: undefined, curated: true, spam: undefined });
    });

    it('lists both coins on AtomOne', async () => {
      const { service } = setup();

      expect((await service.getTokenList(account, COSMOS_NETWORK)).map(token => token.id)).toEqual(['uatone', 'uphoton']);
    });

    it('keeps stored user tokens, ignores stale stored coins and adds new discoveries', async () => {
      const { service, repository, assets } = setup();
      const custom = managed({ id: 'custom', visible: false });
      const discoveredKnown = makeToken({ id: 'custom', name: 'Discovered copy' });
      const discoveredNew = makeToken({ id: 'fresh' });

      repository.save(account.id, GNO_NETWORK.id, [managed({ ...gnot, visible: false, source: 'default' }), custom]);
      assets.discoverHeldTokens.mockResolvedValue([discoveredKnown, discoveredNew]);
      const list = await service.getTokenList(account, GNO_NETWORK);

      expect(list.map(token => [token.id, token.visible, token.source])).toEqual([
        ['ugnot', true, 'default'],
        ['custom', false, 'custom'],
        ['fresh', true, 'discovered'],
      ]);
      expect(list[1].name).toBe('Foo');
    });

    it('refreshes metadata from resources but keeps visibility and source', async () => {
      const { service, repository, assets } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'foo', name: 'Old', visible: false, source: 'discovered' })]);
      assets.getCuratedTokens.mockResolvedValue([makeToken({ id: 'foo', name: 'New' })]);
      const [, foo] = await service.getTokenList(account, GNO_NETWORK);

      expect(foo).toMatchObject({ id: 'foo', name: 'New', visible: false, source: 'discovered' });
    });

    it('falls back to stored tokens when resources and discovery fail', async () => {
      const { service, repository, assets } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'foo' })]);
      assets.getCuratedTokens.mockRejectedValue(new Error('down'));
      assets.discoverHeldTokens.mockRejectedValue(new Error('down'));
      expect((await service.getTokenList(account, GNO_NETWORK)).map(token => token.id)).toEqual(['ugnot', 'foo']);
    });

    it('keeps lists separate per network', async () => {
      const { service, repository } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'foo' })]);
      expect((await service.getTokenList(account, networkById('onyx-1'))).map(token => token.id)).toEqual(['ugnot']);
    });
  });

  describe('getStoredToken', () => {
    it('returns coins without a stored list', () => {
      expect(setup().service.getStoredToken(account, GNO_NETWORK, 'ugnot')).toEqual({ ...gnot, visible: true, source: 'default' });
    });

    it('returns stored tokens and undefined otherwise', () => {
      const { service, repository } = setup();

      expect(service.getStoredToken(account, GNO_NETWORK, 'foo')).toBeUndefined();
      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'foo' })]);
      expect(service.getStoredToken(account, GNO_NETWORK, 'foo')?.id).toBe('foo');
      expect(service.getStoredToken(account, GNO_NETWORK, 'bar')).toBeUndefined();
    });
  });

  describe('setVisibility', () => {
    it('toggles tokens but never hides coins', () => {
      const { service, repository } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ ...gnot, source: 'default' }), managed({ id: 'foo' })]);
      service.setVisibility(account, GNO_NETWORK, 'ugnot', false);
      service.setVisibility(account, GNO_NETWORK, 'foo', false);
      expect(repository.get(account.id, GNO_NETWORK.id)?.map(token => token.visible)).toEqual([true, false]);
    });

    it('stores an empty list when nothing was stored yet', () => {
      const { service, repository } = setup();

      service.setVisibility(account, GNO_NETWORK, 'foo', false);
      expect(repository.get(account.id, GNO_NETWORK.id)).toEqual([]);
    });
  });

  describe('addCustomToken', () => {
    it('adds a registry token by trimmed id', async () => {
      const { service, repository, assets } = setup();

      assets.findToken.mockResolvedValue(makeToken({ id: 'foo' }));
      expect(await service.addCustomToken(account, GNO_NETWORK, '  foo ')).toMatchObject({ id: 'foo', source: 'custom', visible: true });
      expect(assets.findToken).toHaveBeenCalledWith('foo', GNO_NETWORK);
      expect(repository.get(account.id, GNO_NETWORK.id)).toHaveLength(1);
    });

    it('re-adding a default token keeps its source, shows it again and does not duplicate', async () => {
      const { service, repository, assets } = setup();

      repository.save(account.id, GNO_NETWORK.id, [managed({ id: 'foo', visible: false, source: 'default' })]);
      assets.findToken.mockResolvedValue(makeToken({ id: 'foo' }));
      expect(await service.addCustomToken(account, GNO_NETWORK, 'foo')).toMatchObject({ source: 'default', visible: true });
      expect(repository.get(account.id, GNO_NETWORK.id)).toHaveLength(1);
    });

    it('promotes an already discovered, unlisted token to custom and keeps it through a refresh', async () => {
      const { service, repository, assets } = setup();
      const foo = makeToken({ id: 'foo' });

      assets.discoverHeldTokens.mockResolvedValue([foo]);
      await service.getTokenList(account, GNO_NETWORK);
      expect(repository.get(account.id, GNO_NETWORK.id)?.find(token => token.id === 'foo')).toMatchObject({ source: 'discovered' });

      assets.findToken.mockResolvedValue(foo);
      expect(await service.addCustomToken(account, GNO_NETWORK, 'foo')).toMatchObject({ source: 'custom', visible: true });

      const refreshed = (await service.getTokenList(account, GNO_NETWORK)).filter(token => token.id === 'foo');

      expect(refreshed).toHaveLength(1);
      expect(refreshed[0]).toMatchObject({ source: 'custom', visible: true });
      expect(refreshed[0].listed).toBeUndefined();
    });

    it('rejects ids missing from the registry', async () => {
      const { service } = setup();

      expect(isAppError(await catchError(() => service.addCustomToken(account, GNO_NETWORK, 'nope')), 'INVALID_REQUEST')).toBe(true);
    });
  });

  it('delegates registry search and balances to the network family assets', async () => {
    const { service, assets, cosmosAssets } = setup();
    const page = { tokens: [], total: 0 };
    const tokens = [makeToken()];

    assets.searchRegistry.mockResolvedValue(page);
    assets.getBalances.mockResolvedValue({ foo: '5' });
    await expect(service.searchRegistry(GNO_NETWORK, 10, 20)).resolves.toBe(page);
    expect(assets.searchRegistry).toHaveBeenCalledWith(GNO_NETWORK, 10, 20);
    await expect(service.getBalances(account, GNO_NETWORK, tokens)).resolves.toEqual({ foo: '5' });
    expect(assets.getBalances).toHaveBeenCalledWith(address, tokens, GNO_NETWORK);
    expect(cosmosAssets.getBalances).not.toHaveBeenCalled();
  });

  it('removes one account or every list', () => {
    const { service, repository } = setup();

    repository.save('a', GNO_NETWORK.id, [managed()]);
    repository.save('b', GNO_NETWORK.id, [managed()]);
    service.removeAccount('a');
    expect(repository.get('a', GNO_NETWORK.id)).toBeUndefined();
    expect(repository.get('b', GNO_NETWORK.id)).toHaveLength(1);
    service.clear();
    expect(repository.get('b', GNO_NETWORK.id)).toBeUndefined();
  });
});
