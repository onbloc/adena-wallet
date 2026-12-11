import { ripemd160, sha256 } from '@cosmjs/crypto';
import { fromBech32, fromHex, toBech32 } from '@cosmjs/encoding';

import { isAppError } from '../../../src/core/errors';
import { keyPairFromPrivateKey } from '../../../src/crypto/key-pair';
import { AccountKind, isKeyAccount, isWatchAccount, requireKeyAccount, WatchAccount } from '../../../src/domain/account';
import { TransactionDraft } from '../../../src/domain/transaction';
import { buildResolveUsernameExpression, GNO_USERS_REALM } from '../../../src/repositories/chain/gno/gno-chain.repository';
import { fingerprintOf } from '../../../src/services/cloud-backup.service';
import { catchError, COSMOS_NETWORK } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const WATCHED = 'g1manfred47kzduec920z88wfr64ylksmdcedlf5';

const codeOf = async (run: () => unknown): Promise<unknown> => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const setup = async () => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();
  const address = env.container.accountService.getAddress(account, network);
  const lookups: { pkgPath: string; expression: string }[] = [];
  const users: Record<string, string> = { moul: WATCHED };

  // Stands in for vm/qeval on r/sys/users: ResolveName(name) -> the user's address or "".
  env.gno.state.evaluate = (pkgPath, expression) => {
    lookups.push({ pkgPath, expression });
    const name = Object.keys(users).find(key => expression === buildResolveUsernameExpression(key));

    return `("${name ? users[name] : ''}" string)`;
  };

  return { ...env, service: env.container.accountService, account, network, address, lookups, users };
};

describe('view-only accounts', () => {
  describe('domain guards', () => {
    it('treats records without a kind as signing accounts', async () => {
      const { account } = await setup();
      const watch: WatchAccount = { id: 'w', kind: AccountKind.WATCH, name: 'W', address: WATCHED, createdAt: 1 };

      expect(account.kind).toBeUndefined();
      expect(isKeyAccount(account)).toBe(true);
      expect(isWatchAccount(watch)).toBe(true);
      expect(isKeyAccount(null)).toBe(false);
      expect(requireKeyAccount(account)).toBe(account);
      expect(await codeOf(() => requireKeyAccount(watch))).toBe('VIEW_ONLY_ACCOUNT');
    });
  });

  describe('resolveWatchTarget', () => {
    it('accepts an address in any case and canonicalizes it', async () => {
      const { service, network, lookups } = await setup();

      await expect(service.resolveWatchTarget(`  ${WATCHED.toUpperCase()} `, network)).resolves.toEqual({ address: WATCHED });
      expect(lookups).toHaveLength(0);
    });

    it('rejects a malformed address without a lookup', async () => {
      const { service, network, lookups } = await setup();

      expect(await codeOf(() => service.resolveWatchTarget(`${WATCHED.slice(0, -1)}6`, network))).toBe('INVALID_ADDRESS');
      expect(await codeOf(() => service.resolveWatchTarget(toBech32('atone', fromBech32(WATCHED).data), network))).toBe('INVALID_ADDRESS');
      expect(await codeOf(() => service.resolveWatchTarget('   ', network))).toBe('INVALID_REQUEST');
      expect(lookups).toHaveLength(0);
    });

    it('resolves a username through r/sys/users on the current network', async () => {
      const { service, network, lookups } = await setup();

      await expect(service.resolveWatchTarget('@Moul', network)).resolves.toEqual({ address: WATCHED, username: 'moul' });
      expect(lookups).toEqual([{ pkgPath: GNO_USERS_REALM, expression: buildResolveUsernameExpression('moul') }]);
      expect(lookups[0].expression).toBe('(func() string { d, _ := ResolveName("moul"); if d == nil { return "" }; return d.Addr().String() })()');
    });

    it('reports a username nobody registered', async () => {
      const { service, network } = await setup();
      const error = await catchError(() => service.resolveWatchTarget('nobody', network));

      expect(isAppError(error, 'WALLET_NOT_FOUND')).toBe(true);
      expect((error as Error).message).toBe('No user named nobody on Mainnet');
    });

    it('rejects input that cannot be a username before asking the chain', async () => {
      const { service, network, lookups } = await setup();

      for (const input of ['has space', '1abc', 'a__b', 'x'.repeat(65), 'name!']) {
        expect(await codeOf(() => service.resolveWatchTarget(input, network))).toBe('INVALID_ADDRESS');
      }

      expect(lookups).toHaveLength(0);
    });

    it('turns a lookup transport failure into a network error', async () => {
      const { gno, service, network } = await setup();

      gno.state.evaluate = () => {
        throw new TypeError('Network request failed');
      };

      expect(await codeOf(() => service.resolveWatchTarget('moul', network))).toBe('NETWORK_ERROR');
    });

    it('does not look up usernames on networks without a name registry', async () => {
      const { service } = await setup();

      expect(await codeOf(() => service.resolveWatchTarget('moul', COSMOS_NETWORK))).toBe('UNSUPPORTED_NETWORK');
    });

    it('refuses an address that is already in the wallet', async () => {
      const { service, network, address, users } = await setup();

      expect(await codeOf(() => service.resolveWatchTarget(address, network))).toBe('WALLET_ALREADY_EXISTS');
      users.me = address;
      expect(await codeOf(() => service.resolveWatchTarget('me', network))).toBe('WALLET_ALREADY_EXISTS');
      await service.addWatchAccount(WATCHED, network);
      expect(await codeOf(() => service.resolveWatchTarget('moul', network))).toBe('WALLET_ALREADY_EXISTS');
    });
  });

  describe('adding and reading', () => {
    it('stores the address, selects it and names it', async () => {
      const { service, network } = await setup();
      const named = await service.addWatchAccount(WATCHED, network, 'moul');

      expect(named).toMatchObject({ kind: AccountKind.WATCH, name: 'moul', address: WATCHED });
      expect(service.getCurrentAccount()?.id).toBe(named.id);
      expect(service.getKeyAccounts()).toHaveLength(1);
      expect(service.getAccounts()).toHaveLength(2);
      await expect(service.addWatchAccount(WATCHED.toUpperCase(), network)).rejects.toMatchObject({ code: 'WALLET_ALREADY_EXISTS' });
      await expect(service.addWatchAccount('g1nope', network)).rejects.toMatchObject({ code: 'INVALID_ADDRESS' });
    });

    it('gives unnamed view-only wallets a default name', async () => {
      const { service, network } = await setup();
      const first = await service.addWatchAccount(WATCHED, network);
      const second = await service.addWatchAccount('g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5', network, '   ');

      expect([first.name, second.name]).toEqual(['View-only 1', 'View-only 2']);
    });

    it('re-encodes the address for each network prefix', async () => {
      const { service, network } = await setup();
      const watch = await service.addWatchAccount(WATCHED, network);

      expect(service.getAddress(watch, network)).toBe(WATCHED);
      expect(service.getAddress(watch, COSMOS_NETWORK)).toMatch(/^atone1/);
      expect(service.findByAddress(service.getAddress(watch, COSMOS_NETWORK), network)?.id).toBe(watch.id);
    });
  });

  describe('signing gates', () => {
    it('never signs or simulates for a view-only account', async () => {
      const { container, service, network } = await setup();
      const watch = await service.addWatchAccount(WATCHED, network);
      const draft: TransactionDraft = { networkId: network.id, chainId: network.chainId, messages: [], fee: { gasWanted: '1', gasFee: '1ugnot' }, memo: '' };

      expect(await codeOf(() => container.transactionService.sign(draft, watch, network))).toBe('VIEW_ONLY_ACCOUNT');
      expect(await codeOf(() => container.transactionService.estimateFee(draft, watch, network))).toBe('VIEW_ONLY_ACCOUNT');
    });
  });

  describe('removal and wallet lifecycle', () => {
    it('removes a view-only account without a password and keeps the last signing account', async () => {
      const { container, service, network, account } = await setup();
      const watch = await service.addWatchAccount(WATCHED, network);

      expect(await codeOf(() => container.walletService.removeAccount(account.id, TEST_PASSWORD))).toBe('INVALID_REQUEST');
      expect(await codeOf(() => container.walletService.removeAccount(watch.id, TEST_PASSWORD))).toBe('INVALID_REQUEST');
      expect(await codeOf(() => container.walletService.removeWatchAccount(account.id))).toBe('INVALID_REQUEST');

      await container.walletService.removeWatchAccount(watch.id);
      expect(service.getAccounts().map(item => item.id)).toEqual([account.id]);
      expect(service.getCurrentAccount()?.id).toBe(account.id);
    });

    it('drops the view-only entry when the key for its address is imported', async () => {
      const { container, service, network } = await setup();
      const privateKey = '2'.repeat(64);
      const address = toBech32('g', ripemd160(sha256(keyPairFromPrivateKey(fromHex(privateKey)).publicKey)));
      const watch = await service.addWatchAccount(address, network);
      const dropScoped = jest.spyOn(container.tokenService, 'removeAccount');

      expect(service.getCurrentAccount()?.id).toBe(watch.id);

      const imported = await container.walletService.importPrivateKey(privateKey);

      expect(service.getAccounts().filter(item => service.getAddress(item, network) === address).map(item => item.id)).toEqual([imported.id]);
      expect(service.getCurrentAccount()?.id).toBe(imported.id);
      expect(dropScoped).toHaveBeenCalledWith(watch.id);
    });

    it('drops the view-only entry when a new HD account derives its address', async () => {
      const { service, network, account } = await setup();
      const other = await service.createAccount(account.keyringId, account.keyringType);
      const address = service.getAddress(other, network);

      service.removeAccount(other.id);
      const watch = await service.addWatchAccount(address, network);

      service.selectAccount(account.id);
      const recreated = await service.createAccount(account.keyringId, account.keyringType);

      expect(service.getAccounts().map(item => item.id)).not.toContain(watch.id);
      expect(service.getAddress(recreated, network)).toBe(address);
      expect(service.getCurrentAccount()?.id).toBe(account.id);
    });

    it('keeps view-only accounts across lock and unlock, out of backups, and drops them on reset', async () => {
      const { container, service, network } = await setup();
      const before = fingerprintOf(service.getAccounts());
      const watch = await service.addWatchAccount(WATCHED, network);

      expect(fingerprintOf(service.getAccounts())).toBe(before);

      container.walletService.lock();
      await container.walletService.unlock(TEST_PASSWORD);
      expect(service.getAccounts().map(item => item.id)).toContain(watch.id);
      expect(service.getKeyAccounts()).toHaveLength(1);

      await container.appResetService.resetAll();
      expect(service.getAccounts()).toEqual([]);
    });
  });
});
