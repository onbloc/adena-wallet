import { fromBase64 } from '@cosmjs/encoding';

import { TransactionPendingError } from '../../../src/core/errors';
import { AiSessionProposal } from '../../../src/domain/ai';
import { GNO_FEE_POLICY } from '../../../src/domain/fee';
import { GnoChainRepository } from '../../../src/repositories/chain/gno/gno-chain.repository';
import { BiometricOutcome } from '../../../src/security/memory-secure-store';
import { SecureKey } from '../../../src/security/secure-keys';
import { parseAiSessionProposal } from '../../../src/services/ai-proposal';
import { setupWallet } from '../../helpers/render-screen';
import { TEST_PASSWORD } from '../../helpers/test-container';

const NOW = 1_800_000_000_000;
const REALM = 'gno.land/r/demo/counter';
const HASH = 'a'.repeat(64);
const FEE = { gasWanted: '1000', gasFee: '10000ugnot' };
const current = (): void => undefined;
const KEY = SecureKey.AI_SESSION_KEY;

const setup = async (importOwner = false) => {
  const { env, account: first } = await setupWallet();
  const { aiSessionService: service, networkService, transactionService: transactions, chainRegistry, walletService, accountService } = env.container;
  const account = importOwner ? await walletService.importPrivateKey('01'.repeat(32)) : first;
  const network = networkService.selectNetwork('onyx-1');
  const address = accountService.getAddress(account, network);
  const chain = chainRegistry.forNetwork(network) as GnoChainRepository;
  const issue: AiSessionProposal = {
    kind: 'session_create',
    id: 'a'.repeat(32),
    chainId: network.chainId,
    masterAddress: address,
    expiresAt: Date.now() + 300_000,
    realms: [REALM],
    spendLimit: '1000000',
    lifetimeSeconds: 900,
  };
  const call: AiSessionProposal = {
    kind: 'session_call',
    id: 'b'.repeat(32),
    chainId: network.chainId,
    masterAddress: address,
    expiresAt: issue.expiresAt,
    realm: REALM,
    func: 'Increment',
    args: [],
  };
  const submit = jest.spyOn(transactions, 'signAndBroadcast').mockImplementation(async (_draft, _account, _network, options) => {
    options?.onSigned?.(HASH);
    return { hash: HASH, height: '10', committed: true };
  });

  jest.spyOn(transactions, 'withEstimatedFee').mockImplementation(async draft => ({ ...draft, fee: FEE }));
  jest.spyOn(transactions, 'assertSufficientFunds').mockResolvedValue();
  const lookup = jest.spyOn(chain, 'getSessionAccount').mockImplementation(async () => {
    const local = service.activeSession(account, network);

    return local
      ? {
          masterAddress: address,
          sessionAddress: local.address,
          publicKey: fromBase64(local.publicKey),
          accountNumber: '3',
          sequence: '5',
          expiresAt: local.expiresAt,
          allowPaths: local.allowPaths,
          spendLimit: local.spendLimit,
          spendUsed: '',
          spendPeriod: '0',
        }
      : null;
  });
  const create = async () => (await service.prepare(issue, account, network)).execute(current);

  return { env, service, account, address, network, chain, issue, call, lookup, submit, create, transactions };
};

describe('Onyx Chat sessions', () => {
  it('writes the local key only on approval, guards it with biometrics, and deletes it after revocation', async () => {
    const { env, service, account, network, issue, submit } = await setup();
    const draft = await service.prepare(issue, account, network);

    expect(await env.secureStore.hasItem(KEY)).toBe(false);
    expect(submit).not.toHaveBeenCalled();
    await expect(draft.execute(current)).resolves.toEqual({ hash: HASH, confirmed: true });
    expect(service.activeSession(account, network)?.state).toBe('active');
    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
    await expect(env.secureStore.getItem(KEY)).rejects.toMatchObject({ code: 'BIOMETRICS_CANCELED' });

    await expect(service.revoke(account, network, current)).resolves.toEqual({ hash: HASH, confirmed: true });
    expect(await env.secureStore.hasItem(KEY)).toBe(false);
    expect(service.activeSession(account, network)).toBeUndefined();
  });

  it('erases the local session only when its owner is deleted, without an on-chain revocation', async () => {
    const { env, service, account, network, create, lookup, submit } = await setup();
    const { accountService, walletService } = env.container;
    const unrelated = await walletService.importPrivateKey('01'.repeat(32));

    await create();
    lookup.mockRejectedValue(new Error('Offline'));
    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;

    await walletService.removeAccount(unrelated.id, TEST_PASSWORD);
    expect(service.activeSession(account, network)?.state).toBe('active');
    expect(await env.secureStore.hasItem(KEY)).toBe(true);

    await accountService.createAccount(account.keyringId, account.keyringType);
    await walletService.removeAccount(account.id, TEST_PASSWORD);
    expect(service.activeSession(account, network)).toBeUndefined();
    expect(await env.secureStore.hasItem(KEY)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('retains the account and vault keyring if authorized local session cleanup fails', async () => {
    const { env, service, account, network, create } = await setup(true);
    const { accountService, keyringSession, walletService } = env.container;

    await create();

    const removeItem = env.secureStore.removeItem.bind(env.secureStore);
    const remove = jest.spyOn(env.secureStore, 'removeItem').mockImplementation(async (key) => {
      if (key !== KEY) {
        await removeItem(key);
      }
    });

    await expect(walletService.removeAccount(account.id, 'wrong password')).rejects.toMatchObject({ code: 'INVALID_PASSWORD' });
    expect(remove).not.toHaveBeenCalledWith(KEY);
    await expect(walletService.removeAccount(account.id, TEST_PASSWORD)).rejects.toMatchObject({ code: 'STORAGE_ERROR' });
    expect(await env.secureStore.hasItem(KEY)).toBe(true);
    expect(service.activeSession(account, network)?.state).toBe('active');
    expect(accountService.getAccount(account.id)).toEqual(account);
    walletService.lock();
    await walletService.unlock(TEST_PASSWORD);
    await expect(keyringSession.withKeyPair(account.keyringId, 0, async pair => pair.publicKey.length)).resolves.toBe(33);

    remove.mockRestore();
    await walletService.removeAccount(account.id, TEST_PASSWORD);
    expect(await env.secureStore.hasItem(KEY)).toBe(false);
    expect(service.activeSession(account, network)).toBeUndefined();
    expect(accountService.getKeyAccounts().map(item => item.id)).not.toContain(account.id);
  });

  it('serializes removal behind ongoing signing and rejects stale approvals for the removed account', async () => {
    const { env, service, account, network, issue, call, chain, create } = await setup();
    const { accountService } = env.container;

    await accountService.createAccount(account.keyringId, account.keyringType);

    const staleIssue = await service.prepare({ ...issue, id: 'c'.repeat(32) }, account, network);

    await create();
    jest.spyOn(chain, 'estimateSessionCallFee').mockResolvedValue({ gasUsed: '1000', gasPrice: '1', denom: 'ugnot', policy: GNO_FEE_POLICY });
    jest.spyOn(chain, 'preflightSessionCall').mockResolvedValue();
    jest.spyOn(chain, 'broadcastTransaction').mockResolvedValue({ hash: HASH, height: '11', committed: true });
    const draft = await service.prepare(call, account, network);

    const signed = Promise.withResolvers<{ encoded: string }>();
    const signing = Promise.withResolvers<void>();

    jest.spyOn(chain, 'signSessionCall').mockImplementation(() => {
      signing.resolve();
      return signed.promise;
    });

    const execute = draft.execute(current);

    await signing.promise;

    const removal = service.withAccountRemoval(account.id, async (discardLocalSession) => {
      await discardLocalSession();
      accountService.removeAccount(account.id);
    });

    expect(await env.secureStore.hasItem(KEY)).toBe(true);
    signed.resolve({ encoded: 'AA==' });

    await expect(execute).resolves.toMatchObject({ confirmed: true });
    await removal;
    await expect(staleIssue.execute(current)).rejects.toMatchObject({ code: 'WALLET_NOT_FOUND' });
    expect(service.activeSession(account, network)).toBeUndefined();
    expect(await env.secureStore.hasItem(KEY)).toBe(false);
  });

  it('blocks session calls while revocation is pending, then erases the key on confirmation', async () => {
    const { env, service, account, network, call, create, submit, transactions } = await setup();

    await create();
    submit.mockImplementationOnce(async (_draft, _account, _network, options) => {
      options?.onSigned?.(HASH);
      throw new TransactionPendingError(HASH);
    });
    const status = jest.spyOn(transactions, 'getTransactionStatus').mockResolvedValue('pending');

    await expect(service.revoke(account, network, current)).resolves.toEqual({ hash: HASH, confirmed: false });
    await expect(service.prepare(call, account, network)).rejects.toThrow('active session');
    expect(await env.secureStore.hasItem(KEY)).toBe(true);
    await service.refresh(account, network);
    expect(await env.secureStore.hasItem(KEY)).toBe(true);

    status.mockResolvedValue('committed');
    await service.refresh(account, network);
    expect(await env.secureStore.hasItem(KEY)).toBe(false);
    expect(service.activeSession(account, network)).toBeUndefined();
  });

  it('does not sign on biometric cancellation and never falls back to the master key', async () => {
    const { env, service, chain, account, network, call, create, submit } = await setup();

    await create();
    jest.spyOn(chain, 'estimateSessionCallFee').mockResolvedValue({ gasUsed: '1000', gasPrice: '1', denom: 'ugnot', policy: GNO_FEE_POLICY });
    jest.spyOn(chain, 'preflightSessionCall').mockResolvedValue();
    const sign = jest.spyOn(chain, 'signSessionCall');
    const draft = await service.prepare(call, account, network);

    env.secureStore.biometricOutcome = BiometricOutcome.CANCEL;
    await expect(draft.execute(current)).rejects.toMatchObject({ code: 'BIOMETRICS_CANCELED' });
    expect(sign).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('signs only the approved call after biometric unlock and wipes the used key', async () => {
    const { service, chain, account, network, call, create, submit } = await setup();

    await create();
    jest.spyOn(chain, 'estimateSessionCallFee').mockResolvedValue({ gasUsed: '1000', gasPrice: '1', denom: 'ugnot', policy: GNO_FEE_POLICY, storageDeposit: '17' });
    const preflight = jest.spyOn(chain, 'preflightSessionCall').mockResolvedValue();
    const sign = jest.spyOn(chain, 'signSessionCall').mockResolvedValue({ encoded: 'AA==' });
    const broadcast = jest.spyOn(chain, 'broadcastTransaction').mockResolvedValue({ hash: HASH, height: '11', committed: true });
    const draft = await service.prepare(call, account, network);

    expect(sign).not.toHaveBeenCalled();
    expect(draft.storageDeposit).toBe('17');
    await expect(draft.execute(current)).resolves.toEqual({ hash: HASH, confirmed: true });
    expect(preflight.mock.calls[0][0].messages).toMatchObject([
      { type: '/vm.m_call', value: { pkg_path: REALM, func: 'Increment', send: '', max_deposit: '17ugnot' } },
    ]);
    expect(sign.mock.calls[0][1].privateKey.every(byte => byte === 0)).toBe(true);
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('ignores stale or replayed issue requests', async () => {
    const { service, account, network, issue, submit } = await setup();
    const draft = await service.prepare(issue, account, network);

    await expect(draft.execute(() => {
      throw new Error('Account changed');
    })).rejects.toThrow('Account changed');
    expect(submit).not.toHaveBeenCalled();
    await draft.execute(current);
    await draft.execute(current);
    expect(submit).toHaveBeenCalledTimes(1);
  });
});

describe('Onyx Chat proposal validation', () => {
  it('requires the chosen signer and rejects changed call data or unexpected coins', () => {
    const id = 'c'.repeat(32);
    const summary = JSON.stringify({ kind: 'session_call', status: 'prepared', proposal_id: id });
    const value = { caller: 'master', pkg_path: REALM, func: 'Increment', send: '', max_deposit: '', args: ['7'] };
    const artifact = {
      id,
      kind: 'session_call',
      from_address: 'master',
      chain_id: 'onyx-1',
      expires_at: new Date(NOW + 300_000).toISOString(),
      pkg_path: REALM,
      func: 'Increment',
      args: [{ name: 'step', type: 'int', value: '7' }],
      warnings: ['unreviewed_realm_code', 'raw_integers'],
      send: '',
      messages: [{ type: '/vm.m_call', value }],
    };

    expect(parseAiSessionProposal('prepare_realm_call', summary, artifact, 'onyx-1', 'master', 'session', NOW)).toMatchObject({ kind: 'session_call', realm: REALM, args: artifact.args });
    expect(parseAiSessionProposal('prepare_realm_call', summary, artifact, 'onyx-1', 'master', 'wallet', NOW)).toBeUndefined();
    expect(parseAiSessionProposal('prepare_realm_call', summary, artifact, 'onyx-1', 'other', 'session', NOW)).toBeUndefined();
    const changed = { ...artifact, messages: [{ type: '/vm.m_call', value: { ...value, send: '1ugnot' } }] };

    expect(parseAiSessionProposal('prepare_realm_call', summary, changed, 'onyx-1', 'master', 'session', NOW)).toBeUndefined();
  });
});
