import { fromBase64, toBase64 } from '@cosmjs/encoding';

import { getAiChainId } from '../config/ai';
import { AppError, AppErrorCode, TransactionPendingError } from '../core/errors';
import { KeyPair, keyPairFromPrivateKey, wipeKeyPair } from '../crypto/key-pair';
import { Account, requireKeyAccount } from '../domain/account';
import { AiSessionProposal } from '../domain/ai';
import { Network } from '../domain/network';
import { BroadcastResult, TransactionDraft } from '../domain/transaction';
import { AI_SESSION_RESULT_KEY_PREFIX, AI_SESSION_STORAGE_KEY } from '../migration/storage-keys';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { GnoChainRepository } from '../repositories/chain/gno/gno-chain.repository';
import { GnoMessage, GnoMessageType } from '../repositories/chain/gno/gno-messages';
import { GnoSessionAccount } from '../repositories/chain/gno/gno-session';
import { SecureKey } from '../security/secure-keys';
import { SecureAccessPolicy, SecureStore } from '../security/secure-store';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';
import { randomBytes } from '../utils/id';
import { SerialQueue } from '../utils/serial-queue';
import { AccountService } from './account.service';
import { KeyringSession } from './keyring-session';
import { TransactionService } from './transaction.service';

const EMPTY_FEE = { gasWanted: '0', gasFee: '' };
const KEY = SecureKey.AI_SESSION_KEY;

interface LocalSession {
  accountId: string;
  masterAddress: string;
  address: string;
  publicKey: string;
  expiresAt: number;
  allowPaths: string[];
  spendLimit: string;
  state: 'issuing' | 'active' | 'revoking';
  adminHash?: string;
  callHash?: string;
}

interface Outcome {
  hash: string;
  confirmed: boolean;
}

interface StoredOutcome extends Outcome {
  failed?: boolean;
}

interface PreparedSessionAction {
  fee: string;
  storageDeposit?: string;
  remaining?: string;
  execute: (assertCurrent: () => void) => Promise<Outcome>;
}

const ugnot = (coin: string): bigint => {
  if (coin === '') {
    return 0n;
  }

  if (!/^\d{1,19}ugnot$/.test(coin)) {
    throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Expected an Onyx fee in ugnot');
  }

  return BigInt(coin.slice(0, -5));
};

const outcomeOf = ({ hash, committed }: BroadcastResult): Outcome => ({ hash, confirmed: committed });

const keyFromBytes = (bytes: Uint8Array): KeyPair => {
  try {
    return keyPairFromPrivateKey(bytes);
  }
  finally {
    bytes.fill(0);
  }
};

export class AiSessionService {
  private readonly queue = new SerialQueue();

  constructor(
    private readonly chainRegistry: ChainRegistry,
    private readonly accounts: AccountService,
    private readonly transactions: TransactionService,
    private readonly wallet: KeyringSession,
    private readonly secure: SecureStore,
    private readonly store: KeyValueStore,
    private readonly now = Date.now,
  ) {}

  activeSession(account: Account, network: Network): LocalSession | undefined {
    const local = this.local;

    return local?.accountId === account.id && getAiChainId(network) === 'onyx-1'
      && local.masterAddress === this.accounts.getAddress(account, network)
      ? local
      : undefined;
  }

  hasUnexpiredSession(accountId: string): boolean {
    const local = this.local;

    return local?.accountId === accountId && local.expiresAt * 1000 > this.now();
  }

  withAccountRemoval(accountId: string, remove: (discardLocalSession: () => Promise<void>) => Promise<void>): Promise<void> {
    // Hold the same queue as signing until the wallet has removed the account itself.
    return this.queue.run(() => remove(async () => {
      if (this.local?.accountId === accountId) {
        await this.discard();
      }
    }));
  }

  async beforeWalletReset(): Promise<void> {
    // Reset has already closed the wallet, so queued work cannot start a new signature.
    await this.queue.run(async () => undefined);
  }

  async refresh(account: Account, network: Network): Promise<void> {
    await this.queue.run(async () => {
      if (getAiChainId(network) !== 'onyx-1') {
        return;
      }

      const record = this.local;
      const own = this.activeSession(account, network);

      if (record && record.expiresAt * 1000 <= this.now()) {
        await this.discard();
      }
      else if (own) {
        await this.reconcile(own, network);
      }
    });
  }

  async prepare(proposal: AiSessionProposal, account: Account, network: Network): Promise<PreparedSessionAction> {
    const master = this.scope(proposal, account, network);
    const chain = this.chain(network);
    const epoch = this.wallet.epoch;
    const guard = (assertCurrent: () => void): void => {
      assertCurrent();
      this.scope(proposal, account, network);

      if (this.wallet.epoch !== epoch || !this.wallet.isUnlocked()) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Unlock the wallet and review this request again');
      }
    };
    const execute = (action: (check: () => void, onSigned: (hash: string) => void) => Promise<BroadcastResult>): PreparedSessionAction['execute'] =>
      assertCurrent => this.queue.run(() => {
        // The signing keyring can still exist after one of its HD accounts was removed.
        this.accounts.getAccount(account.id);
        return this.executeOnce(proposal, network, () => guard(assertCurrent), action);
      });

    if (proposal.kind === 'session_create') {
      await this.refresh(account, network);

      if (this.local) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'Revoke the existing Onyx Chat session first');
      }

      if (!await this.secure.getBiometryKind()) {
        throw new AppError(AppErrorCode.BIOMETRICS_UNAVAILABLE, 'Set up device biometrics before creating an Onyx Chat session');
      }

      const allowPaths = proposal.realms.map(realm => `vm/exec:${realm}`);
      const spendLimit = `${proposal.spendLimit}ugnot`;
      // Simulation needs a different public key from the master account.
      const previewKey = keyFromBytes(randomBytes(32));

      wipeKeyPair(previewKey);
      const template = chain.buildSessionIssueDraft({ masterAddress: master, publicKey: previewKey.publicKey, allowPaths, spendLimit, expiresAt: Math.floor(this.now() / 1000) + proposal.lifetimeSeconds, fee: EMPTY_FEE }, network);
      const draft = await this.transactions.withEstimatedFee(template, account, network, undefined, { signing: false });

      return {
        fee: draft.fee.gasFee,
        execute: execute(async (check, onSigned) => {
          if (this.local) {
            throw new AppError(AppErrorCode.INVALID_REQUEST, 'Revoke the existing Onyx Chat session first');
          }

          const key = keyFromBytes(randomBytes(32));
          const expiresAt = Math.floor(this.now() / 1000) + proposal.lifetimeSeconds;
          const local: LocalSession = {
            accountId: account.id,
            masterAddress: master,
            address: chain.deriveAddress(key.publicKey, network),
            publicKey: toBase64(key.publicKey),
            expiresAt,
            allowPaths,
            spendLimit,
            state: 'issuing',
          };
          const issue = chain.buildSessionIssueDraft({ masterAddress: master, publicKey: key.publicKey, allowPaths, spendLimit, expiresAt, fee: draft.fee }, network);

          this.save(local);

          try {
            try {
              await this.secure.setItem(KEY, toBase64(key.privateKey), { policy: SecureAccessPolicy.BIOMETRIC, prompt: { title: 'Protect Onyx session key' } });
            }
            finally {
              wipeKeyPair(key);
            }

            check();
            await this.transactions.assertSufficientFunds(issue, account, network);
            const result = await this.transactions.signAndBroadcast(issue, account, network, {
              onSigned: (hash) => {
                onSigned(hash);
                this.save({ ...local, adminHash: hash });
              },
            });

            if (result.committed) {
              this.save({ ...local, state: 'active' });
            }

            return result;
          }
          catch (error) {
            if (!(error instanceof TransactionPendingError)) {
              await this.discard();
            }

            throw error;
          }
        }),
      };
    }

    const args = proposal.args.map(arg => arg.value);
    const draft: TransactionDraft<Extract<GnoMessage, { type: typeof GnoMessageType.VM_CALL }>> = {
      chainId: network.chainId,
      networkId: network.id,
      fee: EMPTY_FEE,
      memo: '',
      messages: [{ type: GnoMessageType.VM_CALL, value: { caller: master, pkg_path: proposal.realm, func: proposal.func, send: '', max_deposit: '', args: args.length ? args : null } }],
    };

    if (proposal.kind === 'realm_call') {
      const estimate = await this.transactions.estimateFee(draft, account, network, { signing: false });
      const call = this.transactions.applyFee(draft, estimate);
      const storageDeposit = estimate.storageDeposit && estimate.storageDeposit !== '0' ? estimate.storageDeposit : '1';

      draft.messages[0].value.max_deposit = `${storageDeposit}ugnot`;

      return {
        fee: call.fee.gasFee,
        storageDeposit,
        execute: execute(async (check, onSigned) => {
          await this.transactions.assertSufficientFunds(call, account, network, undefined, storageDeposit);
          check();
          return this.transactions.signAndBroadcast(call, account, network, { onSigned });
        }),
      };
    }

    const session = await this.requireSession(account, network, proposal.realm);
    const estimate = await chain.estimateSessionCallFee(draft, session, network);
    const call = { ...draft, fee: this.transactions.applyFee(draft, estimate).fee };
    const remaining = ugnot(session.spendLimit) - ugnot(session.spendUsed);
    const storageDeposit = estimate.storageDeposit && estimate.storageDeposit !== '0' ? estimate.storageDeposit : '1';

    draft.messages[0].value.max_deposit = `${storageDeposit}ugnot`;

    return {
      fee: call.fee.gasFee,
      storageDeposit,
      remaining: String(remaining),
      execute: execute(async (check, onSigned) => {
        const fresh = await this.requireSession(account, network, proposal.realm);

        if (fresh.sessionAddress !== session.sessionAddress || ugnot(call.fee.gasFee) > ugnot(fresh.spendLimit) - ugnot(fresh.spendUsed)) {
          throw new AppError(AppErrorCode.INVALID_AMOUNT, 'The reviewed session changed or has insufficient remaining limit');
        }

        try {
          await chain.preflightSessionCall(call, fresh, network);
        }
        catch (error) {
          throw error instanceof AppError && error.code === AppErrorCode.TRANSACTION_FAILED
            ? new AppError(AppErrorCode.INVALID_REQUEST, 'The session call no longer passes the network checks. Review again.')
            : error;
        }

        check();
        const storedKey = await this.secure.getItem(KEY, { prompt: { title: 'Sign Onyx session call' } });

        check();

        if (!storedKey) {
          throw new AppError(AppErrorCode.WALLET_NOT_FOUND, 'The Onyx session key is no longer on this device');
        }

        const key = keyFromBytes(fromBase64(storedKey));

        const signed = await chain.signSessionCall(call, key, fresh, network).finally(() => wipeKeyPair(key));

        check();
        const local = this.activeSession(account, network);

        if (!local || local.state !== 'active' || local.address !== fresh.sessionAddress) {
          throw new AppError(AppErrorCode.INVALID_REQUEST, 'The active session changed');
        }

        const hash = chain.transactionHash(signed);

        onSigned(hash);
        this.save({ ...local, callHash: hash });

        try {
          return await chain.broadcastTransaction(signed, network);
        }
        catch (error) {
          if (!(error instanceof TransactionPendingError)) {
            this.save(local);
          }

          throw error;
        }
      }),
    };
  }

  async revoke(account: Account, network: Network, assertCurrent: () => void): Promise<Outcome> {
    return this.queue.run(async () => {
      const local = this.activeSession(account, network);

      if (!local) {
        throw new AppError(AppErrorCode.INVALID_REQUEST, 'No Onyx Chat session on this device');
      }

      const chain = this.chain(network);
      const epoch = this.wallet.epoch;
      const check = (): void => {
        assertCurrent();

        if (!this.wallet.isUnlocked() || this.wallet.epoch !== epoch) {
          throw new AppError(AppErrorCode.WALLET_LOCKED, 'Unlock the wallet and review again');
        }
      };

      check();

      if (local.state === 'revoking' && local.adminHash) {
        const status = await this.transactions.getTransactionStatus(local.adminHash, network);

        if (status === 'committed') {
          await this.discard();
          return { hash: local.adminHash, confirmed: true };
        }

        if (status === 'pending') {
          return { hash: local.adminHash, confirmed: false };
        }
      }

      await this.reconcile(local, network);
      const current = this.activeSession(account, network);

      if (!current) {
        return { hash: '', confirmed: true };
      }

      if (current.state !== 'active') {
        throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, 'Wait for session issuance to confirm');
      }

      const revoke = chain.buildSessionRevokeDraft({ masterAddress: current.masterAddress, sessionAddress: current.address, publicKey: fromBase64(current.publicKey), fee: EMPTY_FEE }, network);
      const tx = await this.transactions.withEstimatedFee(revoke, account, network, undefined, { signing: false });

      await this.transactions.assertSufficientFunds(tx, account, network);
      check();
      let result: BroadcastResult;

      try {
        result = await this.transactions.signAndBroadcast(tx, account, network, {
          onSigned: (hash) => {
            check();
            this.save({ ...current, state: 'revoking', adminHash: hash });
          },
        });
      }
      catch (error) {
        if (error instanceof TransactionPendingError) {
          return { hash: error.hash, confirmed: false };
        }

        this.save(current);
        throw error;
      }

      if (result.committed) {
        await this.discard();
      }

      return outcomeOf(result);
    });
  }

  async checkResult(proposal: AiSessionProposal, account: Account, network: Network): Promise<Outcome | undefined> {
    if (proposal.chainId !== getAiChainId(network) || proposal.masterAddress !== this.accounts.getAddress(account, network)) {
      return undefined;
    }

    await this.refresh(account, network);
    return this.readResult(proposal, network);
  }

  private async readResult(proposal: AiSessionProposal, network: Network): Promise<Outcome | undefined> {
    const key = this.resultKey(proposal);
    const result = readJson<StoredOutcome>(this.store, key);

    if (result?.failed) {
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'The chain rejected the transaction');
    }

    if (!result || result.confirmed) {
      return result;
    }

    const status = await this.transactions.getTransactionStatus(result.hash, network);

    if (status === 'failed') {
      writeJson(this.store, key, { ...result, failed: true });
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, 'The chain rejected the transaction');
    }

    if (status === 'committed') {
      result.confirmed = true;
      writeJson(this.store, key, result);
    }

    return result;
  }

  private get local(): LocalSession | undefined {
    return readJson<LocalSession>(this.store, AI_SESSION_STORAGE_KEY);
  }

  private save(local: LocalSession): void {
    writeJson(this.store, AI_SESSION_STORAGE_KEY, local);
  }

  private async discard(): Promise<void> {
    await this.secure.removeItem(KEY);

    if (await this.secure.hasItem(KEY)) {
      throw new AppError(AppErrorCode.STORAGE_ERROR, 'Could not delete the Onyx session key. Try again.');
    }

    this.store.remove(AI_SESSION_STORAGE_KEY);
  }

  private chain(network: Network): GnoChainRepository {
    const chain = this.chainRegistry.forNetwork(network);

    if (!(chain instanceof GnoChainRepository)) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Onyx session transactions require Gno');
    }

    return chain;
  }

  private scope(proposal: AiSessionProposal, account: Account, network: Network): string {
    requireKeyAccount(account);
    const chainId = getAiChainId(network);
    const master = this.accounts.getAddress(account, network);

    if (!chainId || proposal.chainId !== chainId || master !== proposal.masterAddress || (proposal.kind !== 'realm_call' && chainId !== 'onyx-1')) {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, 'The proposal belongs to a different wallet or network');
    }

    if (!(this.now() < proposal.expiresAt)) {
      throw new AppError(AppErrorCode.REQUEST_EXPIRED, 'This proposal expired. Ask Chat again');
    }

    return master;
  }

  private resultKey(proposal: AiSessionProposal): string {
    return `${AI_SESSION_RESULT_KEY_PREFIX}${proposal.chainId}.${proposal.masterAddress}.${proposal.id}`;
  }

  private async executeOnce(proposal: AiSessionProposal, network: Network, check: () => void,
    action: (check: () => void, onSigned: (hash: string) => void) => Promise<BroadcastResult>): Promise<Outcome> {
    check();
    const key = this.resultKey(proposal);
    const prior = await this.readResult(proposal, network);

    if (prior) {
      return prior;
    }

    check();
    let signedHash: string | undefined;

    try {
      const result = outcomeOf(await action(check, (hash) => {
        check();
        writeJson(this.store, key, { hash, confirmed: false });
        signedHash = hash;
      }));

      writeJson(this.store, key, result);
      return result;
    }
    catch (error) {
      if (error instanceof TransactionPendingError) {
        return { hash: error.hash, confirmed: false };
      }

      if (signedHash) {
        if (error instanceof AppError && error.code === AppErrorCode.TRANSACTION_FAILED) {
          writeJson(this.store, key, { hash: signedHash, confirmed: false, failed: true });
        }
        else {
          this.store.remove(key);
        }
      }

      throw error;
    }
  }

  private async reconcile(local: LocalSession, network: Network): Promise<void> {
    if (local.state === 'issuing' && !local.adminHash) {
      await this.discard();
      return;
    }

    if (local.adminHash) {
      const status = await this.transactions.getTransactionStatus(local.adminHash, network);

      if (status === 'pending') {
        return;
      }

      if ((local.state === 'issuing' && status === 'failed') || (local.state === 'revoking' && status === 'committed')) {
        await this.discard();
        return;
      }

      this.save({ ...local, state: 'active', adminHash: undefined });
    }

    const remote = await this.chain(network).getSessionAccount(local.masterAddress, local.address, network);

    if (!remote || remote.expiresAt * 1000 <= this.now()) {
      await this.discard();
    }
  }

  private async requireSession(account: Account, network: Network, realm: string): Promise<GnoSessionAccount> {
    const local = this.activeSession(account, network);
    const grant = `vm/exec:${realm}`;

    if (!local || local.state !== 'active' || local.expiresAt * 1000 <= this.now() || !local.allowPaths.includes(grant)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Create an active session for this exact Onyx realm first');
    }

    if (local.callHash && await this.transactions.getTransactionStatus(local.callHash, network) === 'pending') {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, 'Wait for the previous session call to confirm');
    }

    const session = await this.chain(network).getSessionAccount(local.masterAddress, local.address, network);

    if (!session || session.expiresAt !== local.expiresAt || session.expiresAt * 1000 <= this.now()
      || session.spendPeriod !== '0' || session.spendLimit !== local.spendLimit || toBase64(session.publicKey) !== local.publicKey
      || session.allowPaths.length !== local.allowPaths.length || !local.allowPaths.every(path => session.allowPaths.includes(path))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The Onyx session is no longer valid');
    }

    return session;
  }
}
