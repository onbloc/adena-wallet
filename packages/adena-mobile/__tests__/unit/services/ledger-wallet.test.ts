import { toBase64 } from '@cosmjs/encoding';

import { AppError, AppErrorCode, isAppError } from '../../../src/core/errors';
import { KeyringType } from '../../../src/crypto/keyring';
import { isLedgerError, LedgerErrorKind } from '../../../src/crypto/ledger/ledger-errors';
import { buildDappRequestUrl } from '../../../src/deeplink/dapp-protocol';
import { KeyAccount } from '../../../src/domain/account';
import { DappTransactionRequest } from '../../../src/domain/dapp';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../src/domain/fee';
import { ChainFamily, Network } from '../../../src/domain/network';
import { BUILT_IN_NETWORKS, getNativeTokenFor } from '../../../src/resources';
import { LEDGER_ONLY_BACKUP_MESSAGE } from '../../../src/services/cloud-backup.service';
import { KeyringSubscriptionSigner } from '../../../src/services/subscription-signer';
import { LEDGER_OVERLAY_MESSAGE } from '../../../src/services/transaction.service';
import { VaultService } from '../../../src/services/vault.service';
import { MemoryKeyValueStore } from '../../../src/storage/memory-key-value-store';
import { connectSession, TestSession } from '../../helpers/dapp-session';
import { createFakeLedger, createFakeLedgerTransport, FAKE_DEVICE } from '../../helpers/fake-ledger';
import { catchError } from '../../helpers/service-fakes';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

const RECIPIENT = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const BACKUP_PASSWORD = 'violet orbit lantern 42';
const ORIGIN = 'https://dapp.example.com';

const ESTIMATE: FeeEstimate = { gasUsed: '100000', gasPrice: '0.001', denom: 'ugnot', policy: GNO_FEE_POLICY };

const codeOf = async (run: () => unknown) => {
  const error = await catchError(run);

  return isAppError(error) ? error.code : error;
};

const vaultOf = (container: ReturnType<typeof createTestContainer>['container']): VaultService =>
  (container.walletService as unknown as { vaultService: VaultService }).vaultService;

// A wallet whose accounts live on a fake Ledger holding TEST_MNEMONIC.
const ledgerEnv = async ({ transport = true, ledgerOptions = {}, indexes = [0, 1] }: { transport?: boolean; ledgerOptions?: Parameters<typeof createFakeLedger>[0]; indexes?: number[] } = {}) => {
  const ledger = createFakeLedger(ledgerOptions);
  const bluetooth = createFakeLedgerTransport(ledger);
  const env = createTestContainer(transport ? { ledgerTransport: bluetooth.factory } : {});
  const accounts = await Promise.all(indexes.map(async hdIndex => ({ hdIndex, publicKey: toBase64((await ledger.keyPairAt(hdIndex)).publicKey) })));
  const account = await env.container.walletService.createLedgerWallet({ accounts, deviceName: FAKE_DEVICE.name, deviceId: FAKE_DEVICE.id, password: TEST_PASSWORD });
  const network = env.container.networkService.getCurrentNetwork();

  return { ...env, ledger, bluetooth, accounts, account, network, service: env.container.transactionService };
};

const hdEnv = async () => {
  const env = createTestContainer();
  const account = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });

  return { ...env, account, network: env.container.networkService.getCurrentNetwork(), service: env.container.transactionService };
};

const pricedTransfer = async (env: { service: ReturnType<typeof createTestContainer>['container']['transactionService'] }, account: KeyAccount, network: Network) =>
  env.service.applyFee(await env.service.createTransferDraft({ account, network, token: getNativeTokenFor(network), toAddress: RECIPIENT, amount: '10' }), ESTIMATE);

describe('Ledger wallets', () => {
  describe('createLedgerWallet', () => {
    it('stores only public keys and lists the accounts as Ledger N', async () => {
      const { container, accounts, account } = await ledgerEnv();
      const { keyrings } = await vaultOf(container).open(TEST_PASSWORD);

      expect(account).toMatchObject({ keyringType: KeyringType.LEDGER, hdIndex: 0, name: 'Ledger 1', publicKey: accounts[0].publicKey });
      expect(container.accountService.getKeyAccounts().map(item => [item.name, item.keyringType])).toEqual([['Ledger 1', 'LEDGER'], ['Ledger 2', 'LEDGER']]);
      expect(container.accountService.getCurrentAccount()?.id).toBe(account.id);
      expect(keyrings).toHaveLength(1);
      expect(Object.keys(keyrings[0]).sort()).toEqual(['accounts', 'createdAt', 'deviceId', 'deviceName', 'id', 'type']);
      expect(keyrings[0]).toMatchObject({ type: KeyringType.LEDGER, accounts, deviceId: FAKE_DEVICE.id });
    });

    it('rejects an empty or malformed account list with nothing stored', async () => {
      const { container } = createTestContainer();

      expect(await codeOf(() => container.walletService.createLedgerWallet({ accounts: [], password: TEST_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);
      expect(await codeOf(() => container.walletService.createLedgerWallet({ accounts: [{ hdIndex: 0, publicKey: 'AAAA' }], password: TEST_PASSWORD }))).toBe(AppErrorCode.INVALID_REQUEST);
      expect(await container.walletService.getStatus()).toBe('empty');
    });

    it('rebuilds the Ledger accounts from the vault when the account list is gone (iOS reinstall)', async () => {
      const { container, secureStore, bluetooth } = await ledgerEnv();

      container.walletService.lock();
      const relaunched = createTestContainer({ relaunch: { secureStore, keyValueStore: new MemoryKeyValueStore() }, ledgerTransport: bluetooth.factory });

      await relaunched.container.walletService.unlock(TEST_PASSWORD);
      expect(relaunched.container.accountService.getKeyAccounts().map(item => [item.name, item.hdIndex, item.keyringType])).toEqual([['Ledger 1', 0, 'LEDGER'], ['Ledger 2', 1, 'LEDGER']]);
    });

    it('never derives a private key for a Ledger account', async () => {
      const { container, account } = await ledgerEnv();

      expect(await codeOf(() => container.keyringSession.withKeyPair(account.keyringId, 0, async () => 'leaked'))).toBe(AppErrorCode.INVALID_REQUEST);
    });
  });

  describe('addLedgerAccounts', () => {
    const setup = async () => {
      const ledger = createFakeLedger();
      const env = createTestContainer({ ledgerTransport: createFakeLedgerTransport(ledger).factory });
      const hd = await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      const keyAt = async (hdIndex: number) => ({ hdIndex, publicKey: toBase64((await ledger.keyPairAt(hdIndex)).publicKey) });

      return { ...env, hd, keyAt };
    };

    it('skips keys already in the wallet and selects the first one added', async () => {
      const { container, keyAt, hd } = await setup();
      // Index 0 of the same seed is the phrase account already in the wallet.
      const added = await container.walletService.addLedgerAccounts({ accounts: [await keyAt(0), await keyAt(1)], deviceId: FAKE_DEVICE.id });

      expect(added.map(account => [account.name, account.hdIndex, account.keyringType])).toEqual([['Ledger 2', 1, 'LEDGER']]);
      expect(container.accountService.getCurrentAccount()?.id).toBe(added[0].id);
      expect(container.accountService.getKeyAccounts().map(account => account.id)).toEqual([hd.id, added[0].id]);
    });

    it('leaves the selection alone with select: false', async () => {
      const { container, keyAt, hd } = await setup();

      await container.walletService.addLedgerAccounts({ accounts: [await keyAt(1)] }, { select: false });
      expect(container.accountService.getCurrentAccount()?.id).toBe(hd.id);
    });

    it('refuses when every key is already added', async () => {
      const { container, keyAt } = await setup();

      await container.walletService.addLedgerAccounts({ accounts: [await keyAt(1)] });
      expect(await codeOf(async () => container.walletService.addLedgerAccounts({ accounts: [await keyAt(0), await keyAt(1)] }))).toBe(AppErrorCode.WALLET_ALREADY_EXISTS);
    });

    it('brings a removed account back under the Ledger keyring that still lists it', async () => {
      const { container, keyAt } = await setup();
      const [first, second] = await container.walletService.addLedgerAccounts({ accounts: [await keyAt(1), await keyAt(2)] });

      await container.walletService.removeAccount(second.id, TEST_PASSWORD);
      const keyringsBefore = (await vaultOf(container).open(TEST_PASSWORD)).keyrings.length;
      const [again] = await container.walletService.addLedgerAccounts({ accounts: [await keyAt(2)] });

      expect(again).toMatchObject({ keyringId: first.keyringId, hdIndex: 2 });
      expect((await vaultOf(container).open(TEST_PASSWORD)).keyrings).toHaveLength(keyringsBefore);
    });

    it('drops the keyring with its last account', async () => {
      const { container, keyAt } = await setup();
      const [only] = await container.walletService.addLedgerAccounts({ accounts: [await keyAt(1)] });

      await container.walletService.removeAccount(only.id, TEST_PASSWORD);
      expect((await vaultOf(container).open(TEST_PASSWORD)).keyrings.map(keyring => keyring.type)).toEqual([KeyringType.HD_WALLET]);
    });
  });

  describe('signing', () => {
    it('produces the same signed tx as the software key of the same account', async () => {
      const hd = await hdEnv();
      const led = await ledgerEnv({ indexes: [0] });
      const software = await hd.service.sign(await pricedTransfer(hd, hd.account, hd.network), hd.account, hd.network);
      const hardware = await led.service.sign(await pricedTransfer(led, led.account, led.network), led.account, led.network);

      expect(hardware).toEqual(software);
      expect(led.ledger.state.signed).toHaveLength(1);
    });

    it('produces the same sign-data proof as the software key, and checks the Ledger message rules first', async () => {
      const hd = await hdEnv();
      const led = await ledgerEnv({ indexes: [0] });
      const signer = hd.container.accountService.getAddress(hd.account, hd.network);
      const content = { signer, data: 'Sign in to Example', origin: ORIGIN, purpose: 'auth/SignIn' };

      expect(await led.service.signArbitrary(led.account, led.network, content)).toEqual(await hd.service.signArbitrary(hd.account, hd.network, content));
      expect(await codeOf(() => led.service.signArbitrary(led.account, led.network, { ...content, data: 'line one\nline two' }))).toBe(AppErrorCode.INVALID_REQUEST);
      expect(led.ledger.state.signed).toHaveLength(1);
    });

    it('signs and broadcasts once the device approves', async () => {
      const { service, account, network, gno } = await ledgerEnv();
      const result = await service.signAndBroadcast(await pricedTransfer({ service }, account, network), account, network);

      expect(result.committed).toBe(true);
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('sends nothing when the user rejects on the device', async () => {
      const { container, service, account, network, gno } = await ledgerEnv({ ledgerOptions: { signStatus: 0x6985 } });
      const error = await catchError(async () => service.signAndBroadcast(await pricedTransfer({ service }, account, network), account, network));

      expect(isLedgerError(error, LedgerErrorKind.USER_REJECTED)).toBe(true);
      expect(isAppError(error, AppErrorCode.USER_REJECTED)).toBe(true);
      expect(gno.state.broadcasts).toHaveLength(0);
      expect(container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(0);
    });

    it('refuses a device holding another seed', async () => {
      const { service, account, network, ledger } = await ledgerEnv();

      ledger.state.mnemonic = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
      const error = await catchError(async () => service.sign(await pricedTransfer({ service }, account, network), account, network));

      expect(isLedgerError(error, LedgerErrorKind.ACCOUNT_MISMATCH)).toBe(true);
      expect(ledger.state.signed).toHaveLength(0);
    });

    it('can retry after the link drops mid-signature, with nothing sent the first time', async () => {
      const { container, service, account, network, gno, ledger, bluetooth } = await ledgerEnv({ ledgerOptions: { holdSign: true } });
      const draft = await pricedTransfer({ service }, account, network);
      const first = service.signAndBroadcast(draft, account, network);

      await ledger.whenSignHeld();
      bluetooth.dropLink();
      expect(isLedgerError(await catchError(() => first), LedgerErrorKind.DISCONNECTED)).toBe(true);
      expect(gno.state.broadcasts).toHaveLength(0);
      expect(container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(0);

      await expect(service.signAndBroadcast(draft, account, network)).resolves.toMatchObject({ committed: true });
      expect(gno.state.broadcasts).toHaveLength(1);
    });

    it('sends nothing when the wallet locks while the device waits for approval', async () => {
      const { container, service, account, network, gno, ledger } = await ledgerEnv({ ledgerOptions: { holdSign: true } });
      const sending = service.signAndBroadcast(await pricedTransfer({ service }, account, network), account, network);

      await ledger.whenSignHeld();
      container.walletService.lock();
      ledger.releaseSign();
      const error = await catchError(() => sending);

      expect(isLedgerError(error, LedgerErrorKind.CANCELLED) || isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(gno.state.broadcasts).toHaveLength(0);
      expect(container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(0);
    });

    it('asks the device nothing when the wallet locks before the signature is requested', async () => {
      const { container, service, account, network, gno, ledger } = await ledgerEnv();
      const draft = await pricedTransfer({ service }, account, network);
      const getAccount = gno.provider.getAccount.bind(gno.provider);

      // The lock lands while the Gno path reads the account, before any Ledger request exists.
      gno.provider.getAccount = async (...args: Parameters<typeof getAccount>) => {
        container.walletService.lock();
        return getAccount(...args);
      };

      expect(await codeOf(() => service.signAndBroadcast(draft, account, network))).toBe(AppErrorCode.WALLET_LOCKED);
      expect(ledger.state.apdus).toHaveLength(0);
      expect(gno.state.broadcasts).toHaveLength(0);
    });

    // The device answers first and the lock lands before the signature is used, so no Ledger request is left for
    // the lock to cancel: only the session check after signing stops the send.
    it.each([
      ['locked', false],
      ['locked and unlocked again', true],
    ])('sends nothing when the wallet is %s after the Ledger signed', async (_label, unlockAgain) => {
      const { container, service, account, network, gno, ledger } = await ledgerEnv();
      const { ledgerService, walletService } = container;
      const deviceSign = ledgerService.sign.bind(ledgerService);

      jest.spyOn(ledgerService, 'sign').mockImplementation(async (...args) => {
        const signature = await deviceSign(...args);

        walletService.lock();

        if (unlockAgain) {
          await walletService.unlock(TEST_PASSWORD);
        }

        return signature;
      });

      const error = await catchError(async () => service.signAndBroadcast(await pricedTransfer({ service }, account, network), account, network));

      expect(isAppError(error, AppErrorCode.WALLET_LOCKED)).toBe(true);
      expect(ledger.state.signed).toHaveLength(1);
      expect(gno.state.broadcasts).toHaveLength(0);
      expect(container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(0);
    });

    it('checks the send is still current after the Ledger signature, before anything is journaled', async () => {
      const { container, service, account, network, gno, ledger } = await ledgerEnv();
      const draft = await pricedTransfer({ service }, account, network);
      let checks = 0;
      const beforeSign = (): void => {
        checks += 1;

        // Before the preflight and before the device prompt it still holds; it changes while the device signs.
        if (checks > 2) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, 'The selection changed');
        }
      };

      expect(await codeOf(() => service.signAndBroadcast(draft, account, network, { beforeSign }))).toBe(AppErrorCode.INVALID_REQUEST);
      expect(checks).toBe(3);
      expect(ledger.state.signed).toHaveLength(1);
      expect(gno.state.broadcasts).toHaveLength(0);
      expect(container.pendingBroadcastRepository.list(account.id, network.chainId)).toHaveLength(0);
    });

    it('checks software keys before the preflight and right before the signature, not after it', async () => {
      const { service, account, network } = await hdEnv();
      const beforeSign = jest.fn();

      await service.signAndBroadcast(await pricedTransfer({ service }, account, network), account, network, { beforeSign });
      expect(beforeSign).toHaveBeenCalledTimes(2);
    });

    it('shows no Ledger prompt when the send stopped being current during the signer lookups', async () => {
      const { service, account, network, gno, ledger } = await ledgerEnv();
      const draft = await pricedTransfer({ service }, account, network);
      let checks = 0;
      const beforeSign = (): void => {
        checks += 1;

        if (checks > 1) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, 'The selection changed');
        }
      };

      expect(await codeOf(() => service.signAndBroadcast(draft, account, network, { beforeSign }))).toBe(AppErrorCode.INVALID_REQUEST);
      expect(ledger.state.signed).toHaveLength(0);
      expect(gno.state.broadcasts).toHaveLength(0);
    });

    it('never signs a fee probe on the Ledger', async () => {
      const { container, service, account, network, ledger, gno } = await ledgerEnv();
      const address = container.accountService.getAddress(account, network);
      const run = { type: '/vm.m_run', value: { caller: address, send: '', max_deposit: '', package: { name: 'main', path: '', files: [{ name: 'main.gno', body: 'package main\nfunc main() {}' }] } } };
      const estimate = await service.estimateFee(service.createDraft(account, network, [run], ''), account, network);

      expect(estimate.storageDepositUnknown).toBe(true);
      expect(ledger.state.apdus).toHaveLength(0);
      expect(gno.state.simulated).toHaveLength(0);
    });

    it('refuses Ledger signing on a Cosmos chain with a clear error', async () => {
      const { service, account, network } = await ledgerEnv();
      const cosmos = BUILT_IN_NETWORKS.find(item => item.family === ChainFamily.COSMOS)!;
      const draft = { ...(await pricedTransfer({ service }, account, network)), networkId: cosmos.id, chainId: cosmos.chainId };

      expect(isLedgerError(await catchError(() => service.estimateFee(draft, account, cosmos)), LedgerErrorKind.UNAVAILABLE)).toBe(true);
      expect(isLedgerError(await catchError(() => service.sign(draft, account, cosmos)), LedgerErrorKind.UNAVAILABLE)).toBe(true);
    });

    it('asks to open Adena where no Ledger can be reached (the Android overlay)', async () => {
      const { service, account, network } = await ledgerEnv({ transport: false });
      const error = await catchError(async () => service.sign(await pricedTransfer({ service }, account, network), account, network));

      expect(isLedgerError(error, LedgerErrorKind.UNAVAILABLE)).toBe(true);
      expect((error as Error).message).toBe(LEDGER_OVERLAY_MESSAGE);
    });

    it('gives no push subscription proof for a Ledger account', async () => {
      const { container, account } = await ledgerEnv();

      await expect(new KeyringSubscriptionSigner(container.keyringSession).sign(account, 'subscribe')).resolves.toBeNull();
    });
  });

  describe('dApp requests', () => {
    const sessions = new WeakMap<object, TestSession>();
    const txRequest = (env: Awaited<ReturnType<typeof ledgerEnv>>, id = 'req-1') => {
      const address = env.container.accountService.getAddress(env.account, env.network);

      // Approval checks the fee-token balance.
      env.gno.state.balances[address] = '1000000000ugnot';
      const session = sessions.get(env) ?? connectSession(env.container.dappService, `${ORIGIN}/cb`);

      sessions.set(env, session);
      return env.container.dappService.parseRequestUrl(buildDappRequestUrl({
        version: 2,
        id,
        method: 'sign-and-broadcast',
        callback: `${ORIGIN}/cb`,
        dapp: { name: 'Example', icon: `${ORIGIN}/icon.png` },
        chainId: env.network.chainId,
        expiresAt: Date.now() + 600_000,
        params: { messages: [{ type: '/bank.MsgSend', value: { from_address: address, to_address: RECIPIENT, amount: '5ugnot' } }] },
      }, session)) as DappTransactionRequest;
    };

    it('records a rejection on the device as the final answer', async () => {
      const env = await ledgerEnv({ ledgerOptions: { signStatus: 0x6985 } });
      const dapp = env.container.dappService;
      const request = txRequest(env);
      const context = dapp.resolveContext(request);
      const { draft } = await dapp.prepareTransaction(request, context);

      expect(await codeOf(() => dapp.approveTransaction(request, context, { draft }))).toBe(AppErrorCode.USER_REJECTED);
      expect(dapp.isProcessed(request)).toBe(true);
      expect(env.gno.state.broadcasts).toHaveLength(0);
    });

    it('lets a dropped link be retried', async () => {
      const env = await ledgerEnv({ ledgerOptions: { holdSign: true } });
      const dapp = env.container.dappService;
      const request = txRequest(env);
      const context = dapp.resolveContext(request);
      const { draft } = await dapp.prepareTransaction(request, context);
      const first = dapp.approveTransaction(request, context, { draft });

      await env.ledger.whenSignHeld();
      env.bluetooth.dropLink();
      expect(isLedgerError(await catchError(() => first), LedgerErrorKind.DISCONNECTED)).toBe(true);
      expect(dapp.isProcessed(request)).toBe(false);
      await expect(dapp.approveTransaction(request, context, { draft })).resolves.toEqual(expect.any(String));
    });

    it('asks to open Adena in the overlay before the user reviews anything', async () => {
      const env = await ledgerEnv({ transport: false });

      expect(isLedgerError(await catchError(() => env.container.dappService.resolveContext(txRequest(env))), LedgerErrorKind.UNAVAILABLE)).toBe(true);
    });
  });

  describe('cloud backup', () => {
    it('leaves Ledger keyrings out of the backup and out of the outdated check', async () => {
      const ledger = createFakeLedger();
      const env = createTestContainer({ ledgerTransport: createFakeLedgerTransport(ledger).factory });
      const backup = env.container.cloudBackupService;

      await env.container.walletService.createWallet({ mnemonic: TEST_MNEMONIC, password: TEST_PASSWORD });
      await env.container.walletService.addLedgerAccounts({ accounts: [{ hdIndex: 1, publicKey: toBase64((await ledger.keyPairAt(1)).publicKey) }] });
      await backup.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD });

      const [fileName] = [...env.cloudBackupStore.files.keys()];
      const content = await backup.openBackup(fileName, BACKUP_PASSWORD);

      expect(content.keyrings.map(keyring => keyring.type)).toEqual([KeyringType.HD_WALLET]);
      expect(content.selected).toBeUndefined();
      expect(backup.getLocalStatus()).toMatchObject({ kind: 'backedUp', outdated: false, mnemonicCount: 1, privateKeyCount: 0 });

      await env.container.walletService.addLedgerAccounts({ accounts: [{ hdIndex: 2, publicKey: toBase64((await ledger.keyPairAt(2)).publicKey) }] });
      expect(backup.getLocalStatus()).toMatchObject({ outdated: false });
    });

    it('refuses to back up a wallet holding only Ledger accounts', async () => {
      const { container } = await ledgerEnv();
      const error = await catchError(() => container.cloudBackupService.createBackup({ walletPassword: TEST_PASSWORD, backupPassword: BACKUP_PASSWORD, confirmPassword: BACKUP_PASSWORD }));

      expect(isAppError(error, AppErrorCode.INVALID_REQUEST)).toBe(true);
      expect((error as Error).message).toBe(LEDGER_ONLY_BACKUP_MESSAGE);
    });
  });
});
