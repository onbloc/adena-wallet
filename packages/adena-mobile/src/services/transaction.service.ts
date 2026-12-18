import { ripemd160, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBase64, toBech32 } from '@cosmjs/encoding';
import { KeySigner } from '@gnolang/tm2-js-client';

import { AppError, AppErrorCode, TransactionPendingError } from '../core/errors';
import { KeyringType } from '../crypto/keyring';
import { LedgerError, LedgerErrorKind } from '../crypto/ledger/ledger-errors';
import {
  ArbitraryMessageContent,
  getArbitraryMessageSignBytes,
  makeArbitraryMessageDoc,
  SECP256K1_PUBKEY_TYPE_URL,
  SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR,
  SignArbitraryResult,
  validateArbitraryMessageContent,
  validateLedgerArbitraryMessage,
} from '../crypto/sign-arbitrary';
import { isTransactionSigner, SigningKey, TransactionSigner } from '../crypto/signer';
import { Account, isLedgerAccount, KeyAccount, requireKeyAccount } from '../domain/account';
import { computeFee, DEFAULT_FEE_SELECTION, FeeEstimate, FeeSelection } from '../domain/fee';
import { ChainFamily, Network } from '../domain/network';
import { Token } from '../domain/token';
import {
  BroadcastResult,
  MessageSummary,
  SignedTransaction,
  SignerSequence,
  TransactionDraft,
  TransactionFee,
  TransactionLookup,
  TransactionStatus,
} from '../domain/transaction';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { SimulationSigner } from '../repositories/chain/chain-repository';
import { PendingBroadcastRecord, PendingBroadcastRepository } from '../repositories/pending-broadcast.repository';
import { getDefaultTokensFor } from '../resources';
import { addAmount, compareAmount, parseCoin } from '../utils/amount';
import { BigNumber } from '../utils/big-number';
import { AccountService } from './account.service';
import { KeyringSession } from './keyring-session';

// Extension's GAS_FEE_SAFETY_MARGIN for the MAX amount.
export const MAX_FEE_SAFETY_MARGIN = 1.2;

// Fee-coin amount a MAX keeps back: the default-tier fee padded by the margin, plus the storage deposit.
export const maxFeeReserve = (estimate: FeeEstimate): string => {
  const { gasWanted } = computeFee(estimate, DEFAULT_FEE_SELECTION);
  const fee = new BigNumber(gasWanted).multipliedBy(estimate.gasPrice).multipliedBy(MAX_FEE_SAFETY_MARGIN).integerValue(BigNumber.ROUND_UP);

  return fee.plus(estimate.storageDeposit ?? '0').toFixed(0);
};

export interface TransferInput {
  account: Account;
  network: Network;
  token: Token;
  toAddress: string;
  // Raw integer amount in the token's smallest unit.
  amount: string;
  memo?: string;
}

const EMPTY_FEE: TransactionFee = { gasWanted: '0', gasFee: '' };

export const PREVIOUS_TRANSACTION_PENDING_MESSAGE = 'A previous transaction is not confirmed yet. Check Activity before sending again.';
export const PREVIOUS_TRANSACTION_RESOLVED_MESSAGE = 'The previous transaction was already settled. Review the send again.';

// The unconfirmed records a replacement review was shown, and the sequence it signs with.
export interface ReplacementTarget {
  accountId: string;
  chainId: string;
  records: PendingBroadcastRecord[];
  pin: SignerSequence;
}

// Signs with a Ledger account; absent where Ledger cannot be reached (e.g. the Android overlay).
export interface HardwareSignerSource {
  // `publicKey` is the one stored with the keyring; the device must hold the same key.
  createSigner(account: KeyAccount, publicKey: Uint8Array, deviceId?: string): TransactionSigner;
}

export const LEDGER_OVERLAY_MESSAGE = 'Open Adena to sign with your Ledger account.';
export const LEDGER_GNO_ONLY_MESSAGE = 'Ledger accounts can sign on Gno networks only.';

export interface SignAndBroadcastOptions {
  // Replace exactly these reviewed records: signed with their sequence, so only one tx can commit.
  replacePending?: ReplacementTarget;
  // Called with the hash once it is journaled, before the tx is sent.
  onSigned?: (hash: string) => void;
  // Called before the preflight and again after the signer's RPC lookups, right before the signature; throwing stops
  // the send with nothing signed. A Ledger signature can take as long as the user needs, so it runs again before that
  // tx is journaled.
  beforeSign?: () => void;
}

export interface EstimateFeeOptions {
  // false never hands the key to the simulation, e.g. before the user approved the tx.
  signing?: boolean;
}

// A record settled by a reconcile. committed/failed: one of its hashes is on chain; not_included: its
// sequence went to another tx. Each removes only that record.
export type SettledPending
  = { id: string; status: 'committed' | 'failed'; hash: string }
    | { id: string; status: 'not_included' };

// Combined state of an account and chain after checking every record. none: nothing left. replaceable:
// every record left is off chain and pinned to the current sequence, so only a replacement of exactly
// `target` may be sent. pending: anything else, stays blocked. `settled` lists only records this call removed.
export type PendingReconciliation
  = ({ status: 'none' } | { status: 'replaceable'; target: ReplacementTarget } | { status: 'pending' })
    & { settled: SettledPending[] };

type RecordOutcome = SettledPending | { status: 'replaceable'; sequence: string } | { status: 'pending' };

// The records one reconcile settled, published once by the call that removed them. Each item is the same
// object that call returns, so a consumer seeing it both ways can tell it was already handled.
export interface PendingSettlement {
  accountId: string;
  chainId: string;
  settled: SettledPending[];
}

export type PendingSettlementListener = (settlement: PendingSettlement) => void;

// Shared by every TransactionService of the JS runtime, so a reconcile in one root (e.g. a dApp approval in
// the Android sheet) reaches the send screens watching that tx in another.
export class PendingSettlementFeed {
  private readonly listeners = new Set<PendingSettlementListener>();

  subscribe(listener: PendingSettlementListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  publish(settlement: PendingSettlement): void {
    this.listeners.forEach((listener) => {
      // A failing screen handler must not fail the reconcile that already removed the record.
      try {
        listener(settlement);
      }
      catch {
        // Ignored on purpose.
      }
    });
  }
}

// Chain-agnostic transaction pipeline: draft -> fee -> sign -> broadcast.
export class TransactionService {
  constructor(
    private readonly chainRegistry: ChainRegistry,
    private readonly accountService: AccountService,
    private readonly keyringSession: KeyringSession,
    private readonly pendingBroadcasts: PendingBroadcastRepository,
    private readonly settlements: PendingSettlementFeed = new PendingSettlementFeed(),
    private readonly hardwareSigners: HardwareSignerSource | null = null,
  ) {}

  // Every record settled by reconcilePending, whoever called it; nothing is replayed to a late listener.
  onPendingSettled(listener: PendingSettlementListener): () => void {
    return this.settlements.subscribe(listener);
  }

  async createTransferDraft(input: TransferInput): Promise<TransactionDraft> {
    return (await this.prepareTransfer(input)).draft;
  }

  // The draft and the token it moves as the chain describes it, which is what the review must show.
  async prepareTransfer({ account, network, token, toAddress, amount, memo }: TransferInput): Promise<{ draft: TransactionDraft; token: Token }> {
    const chain = this.chainRegistry.forNetwork(network);

    if (!chain.isValidAddress(toAddress, network)) {
      throw new AppError(AppErrorCode.INVALID_ADDRESS, 'Enter a valid address');
    }

    if (compareAmount(amount, '0') <= 0) {
      throw new AppError(AppErrorCode.INVALID_AMOUNT, 'Enter an amount greater than zero');
    }

    const fromAddress = this.accountService.getAddress(account, network);
    const built = await this.chainRegistry.assets(network).buildTransfer({ network, fromAddress, toAddress, token, amount });

    return {
      draft: { networkId: network.id, chainId: network.chainId, messages: built.messages, fee: EMPTY_FEE, memo: memo ?? '' },
      token: built.token,
    };
  }

  createDraft(account: Account, network: Network, rawMessages: unknown[], memo: string): TransactionDraft {
    const chain = this.chainRegistry.forNetwork(network);
    const signerAddress = this.accountService.getAddress(account, network);

    return {
      networkId: network.id,
      chainId: network.chainId,
      messages: chain.parseMessages(rawMessages, signerAddress),
      fee: EMPTY_FEE,
      memo,
    };
  }

  describe(draft: TransactionDraft, network: Network): MessageSummary[] {
    return this.chainRegistry.forNetwork(network).describeMessages(draft.messages, network);
  }

  estimateFee(draft: TransactionDraft, account: Account, network: Network, { signing = true }: EstimateFeeOptions = {}): Promise<FeeEstimate> {
    const keyAccount = requireKeyAccount(account);
    const ledger = keyAccount.keyringType === KeyringType.LEDGER;

    // A Ledger account only signs Gno amino sign bytes; failing here shows it before the user reviews anything.
    if (ledger && network.family !== ChainFamily.GNO) {
      return Promise.reject(new LedgerError(LedgerErrorKind.UNAVAILABLE, LEDGER_GNO_ONLY_MESSAGE));
    }

    const signer: SimulationSigner = {
      publicKey: fromBase64(keyAccount.publicKey),
      // A probe is never signed on a Ledger: it would ask the user to approve a tx that is not sent.
      withKey: signing && !ledger && this.keyringSession.isUnlocked()
        ? <T>(task: (key: SigningKey) => Promise<T>): Promise<T> => this.keyringSession.withKeyPair(keyAccount.keyringId, keyAccount.hdIndex, task)
        : undefined,
    };

    return this.chainRegistry.forNetwork(network).estimateFee(draft, signer, network);
  }

  applyFee(draft: TransactionDraft, estimate: FeeEstimate, selection: FeeSelection = DEFAULT_FEE_SELECTION): TransactionDraft {
    const { gasWanted, gasFee } = computeFee(estimate, selection);

    return { ...draft, fee: { gasWanted, gasFee } };
  }

  async withEstimatedFee(
    draft: TransactionDraft,
    account: Account,
    network: Network,
    selection?: FeeSelection,
    options?: EstimateFeeOptions,
  ): Promise<TransactionDraft> {
    return this.applyFee(draft, await this.estimateFee(draft, account, network, options), selection);
  }

  // Fee preview shown before an amount is entered: a one-unit transfer is simulated, as gas barely depends on the amount.
  // Advisory only, so it never signs; code-bearing transfers fall back to the static gas estimate.
  async estimateTransferFee(input: Omit<TransferInput, 'amount' | 'memo'>): Promise<FeeEstimate> {
    const draft = await this.createTransferDraft({ ...input, amount: '1' });

    return this.estimateFee(draft, input.account, input.network, { signing: false });
  }

  // Largest amount of `token` that still leaves room for the network fee and the storage
  // deposit when both are paid in the same coin. Mirrors the extension's MAX: the fee is
  // simulated for ~90% of the balance and padded by MAX_FEE_SAFETY_MARGIN.
  async maxTransferAmount(input: { account: Account; network: Network; token: Token; toAddress: string; balance: string }): Promise<string> {
    const { account, network, token, toAddress, balance } = input;

    if (token.denom !== network.feeToken.denom || compareAmount(balance, '0') <= 0) {
      return balance;
    }

    const probeAmount = new BigNumber(balance).multipliedBy(0.9).integerValue(BigNumber.ROUND_DOWN).toFixed(0);
    const draft = await this.createTransferDraft({ account, network, token, toAddress, amount: probeAmount === '0' ? balance : probeAmount });
    const estimate = await this.estimateFee(draft, account, network);
    const max = new BigNumber(balance).minus(maxFeeReserve(estimate));

    return BigNumber.max(max, 0).toFixed(0);
  }

  // Every token involved (fee token, transferred token) must cover its own total,
  // including a Gno storage deposit paid in the fee token. A null deposit was not measured:
  // the fee token must then keep something beyond the known costs. `readBalances` lets a flow
  // check the same balances it showed, e.g. tokens the registry does not list.
  async assertSufficientFunds(
    draft: TransactionDraft,
    account: Account,
    network: Network,
    transfer?: { token: Token; amount: string },
    storageDeposit: string | null = '0',
    readBalances?: (tokens: Token[]) => Promise<Record<string, string>>,
  ): Promise<void> {
    const fee = parseCoin(draft.fee.gasFee);
    const feeToken = getDefaultTokensFor(network).find(token => token.denom === (fee?.denom ?? network.feeToken.denom));
    const required = new Map<string, { token: Token; amount: string }>();

    if (feeToken && fee) {
      required.set(feeToken.id, { token: feeToken, amount: addAmount(fee.amount, storageDeposit ?? '0') });
    }

    if (transfer) {
      const existing = required.get(transfer.token.id);

      required.set(transfer.token.id, { token: transfer.token, amount: addAmount(existing?.amount ?? '0', transfer.amount) });
    }

    if (required.size === 0) {
      return;
    }

    const tokens = [...required.values()].map(item => item.token);
    const balances = await (readBalances
      ? readBalances(tokens)
      : this.chainRegistry.assets(network).getBalances(this.accountService.getAddress(account, network), tokens, network))
      .catch((error: unknown) => {
        throw error instanceof AppError ? error : new AppError(AppErrorCode.NETWORK_ERROR, (error as Error)?.message ?? 'The balance could not be read', { cause: error });
      });

    for (const { token, amount } of required.values()) {
      const balance = balances[token.id] ?? '0';
      const shortfall = compareAmount(balance, amount);

      if (shortfall < 0) {
        const isFeeToken = token.id === feeToken?.id;
        // Everything else fits; only the deposit locked on top does not.
        const forDeposit = isFeeToken && storageDeposit !== null && compareAmount(storageDeposit, '0') > 0 && compareAmount(addAmount(balance, storageDeposit), amount) >= 0;
        const forFee = isFeeToken && transfer?.token.id !== token.id;
        const message = forDeposit
          ? `Insufficient ${token.symbol} for the network fee and storage deposit`
          : forFee ? `Insufficient ${token.symbol} for the network fee` : `Insufficient ${token.symbol} balance`;

        throw new AppError(AppErrorCode.INSUFFICIENT_BALANCE, message);
      }

      if (shortfall === 0 && storageDeposit === null && token.id === feeToken?.id) {
        throw new AppError(AppErrorCode.INSUFFICIENT_BALANCE, `Insufficient ${token.symbol} for the storage deposit`);
      }
    }
  }

  // `pin` signs with exactly that sequence and fails unless it is still the on-chain one; `beforeSign` runs right before
  // the signature.
  async sign(draft: TransactionDraft, account: Account, network: Network, pin?: SignerSequence, beforeSign?: () => void): Promise<SignedTransaction> {
    if (draft.networkId !== network.id || draft.chainId !== network.chainId) {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, 'Transaction network does not match');
    }

    const keyAccount = requireKeyAccount(account);
    const chain = this.chainRegistry.forNetwork(network);

    return this.withSigningKey(keyAccount, network, key => chain.signTransaction(draft, key, network, pin, beforeSign));
  }

  // Software keys sign inside withKeyPair exactly as before; a Ledger account gets a device signer. A lock while the
  // device waits for approval fails the request, so a signature is never used by a session that was closed.
  private async withSigningKey<T>(account: KeyAccount, network: Network, task: (key: SigningKey) => Promise<T>): Promise<T> {
    if (account.keyringType !== KeyringType.LEDGER) {
      return this.keyringSession.withKeyPair(account.keyringId, account.hdIndex, task);
    }

    if (network.family !== ChainFamily.GNO) {
      throw new LedgerError(LedgerErrorKind.UNAVAILABLE, LEDGER_GNO_ONLY_MESSAGE);
    }

    if (!this.hardwareSigners) {
      throw new LedgerError(LedgerErrorKind.UNAVAILABLE, LEDGER_OVERLAY_MESSAGE);
    }

    const epoch = this.keyringSession.epoch;
    const assertSession = (): void => {
      if (this.keyringSession.epoch !== epoch || !this.keyringSession.isUnlocked()) {
        throw new AppError(AppErrorCode.WALLET_LOCKED, 'Adena locked while your Ledger was signing. Nothing was sent.');
      }
    };
    const publicKey = await this.keyringSession.getPublicKey(account.keyringId, account.hdIndex);
    const signer = this.hardwareSigners.createSigner(account, publicKey, this.keyringSession.getLedgerDeviceId(account.keyringId));
    // The task may await RPC calls before signing; a lock in between must not bring up a device prompt.
    const result = await task({
      ...signer,
      signBytes: (signBytes) => {
        assertSession();
        return signer.signBytes(signBytes);
      },
    });

    assertSession();
    return result;
  }

  // Gno sign-data proof bound to the network's chain id; the key must derive `signer`.
  async signArbitrary(account: Account, network: Network, content: Omit<ArbitraryMessageContent, 'chainId'>): Promise<SignArbitraryResult> {
    if (network.family !== ChainFamily.GNO) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, 'Arbitrary message signing is available on Gno networks only');
    }

    const doc = { ...content, chainId: network.chainId };
    const invalid = validateArbitraryMessageContent(doc);

    if (invalid) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, invalid);
    }

    const keyAccount = requireKeyAccount(account);
    const ledgerInvalid = isLedgerAccount(keyAccount) ? validateLedgerArbitraryMessage(doc) : null;

    if (ledgerInvalid) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, ledgerInvalid);
    }

    return this.withSigningKey(keyAccount, network, async (key) => {
      if (toBech32(network.addressPrefix, ripemd160(sha256(key.publicKey))) !== content.signer) {
        throw new AppError(AppErrorCode.ACCOUNT_MISMATCH, SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR);
      }

      const signed = makeArbitraryMessageDoc(doc);
      const signBytes = getArbitraryMessageSignBytes(signed);
      const signature = isTransactionSigner(key)
        ? await key.signBytes(signBytes)
        : await new KeySigner(key.privateKey, key.publicKey, network.addressPrefix).signData(signBytes);

      return {
        signed,
        signature: { pubKey: { typeUrl: SECP256K1_PUBKEY_TYPE_URL, value: toBase64(key.publicKey) }, signature: toBase64(signature) },
      };
    });
  }

  broadcast(signed: SignedTransaction, network: Network): Promise<BroadcastResult> {
    return this.chainRegistry.forNetwork(network).broadcastTransaction(signed, network);
  }

  getTransactionStatus(hash: string, network: Network): Promise<TransactionStatus> {
    return this.chainRegistry.forNetwork(network).getTransactionStatus(hash, network);
  }

  // The hash is persisted before sending, so a kill mid-broadcast still blocks a re-send after restart.
  // It is dropped only on a definite outcome; an unknown or uncommitted one keeps it until reconcilePending settles it.
  // Records are scoped by chain id, so a custom network on the same chain shares the block.
  async signAndBroadcast(
    draft: TransactionDraft,
    account: Account,
    network: Network,
    { replacePending, onSigned, beforeSign }: SignAndBroadcastOptions = {},
  ): Promise<BroadcastResult> {
    beforeSign?.();

    const pin = replacePending?.pin;

    if (replacePending) {
      this.verifyReplacement(replacePending, account, network);
    }
    else {
      this.assertNoPendingBroadcast(account, network);
    }

    const signed = await this.sign(draft, account, network, pin, beforeSign);

    // The user may have switched account or network, or the request expired, while the device waited.
    if (isLedgerAccount(account)) {
      beforeSign?.();
    }

    const hash = this.chainRegistry.forNetwork(network).transactionHash(signed);
    // Checked again right before saving: another send or a reconcile may have run while this one was signing.
    const records = this.pendingBroadcasts.list(account.id, network.chainId);
    // Re-signing the same draft with the same sequence yields the same tx, which is already tracked.
    const alreadyTracked = records.some(record => record.hashes.includes(hash));

    if (replacePending) {
      // A record added or resolved while signing changes what the pin covers.
      this.assertReplacing(replacePending, account, network, records);

      if (!alreadyTracked) {
        // One record keeps its replacements together; with several, the replacement is its own record.
        if (records.length === 1) {
          this.pendingBroadcasts.update({ ...records[0], hashes: [...records[0].hashes, hash] });
        }
        else {
          this.pendingBroadcasts.add({ hashes: [hash], accountId: account.id, chainId: network.chainId, createdAt: Date.now(), ...replacePending.pin });
        }
      }
    }
    else {
      this.assertNoPendingBroadcast(account, network);
      this.pendingBroadcasts.add({
        hashes: [hash],
        accountId: account.id,
        chainId: network.chainId,
        createdAt: Date.now(),
        sequence: signed.sequence,
        accountNumber: signed.accountNumber,
      });
    }

    try {
      onSigned?.(hash);
    }
    catch (error) {
      // Nothing was sent, so the hash must not block the next send.
      if (!alreadyTracked) {
        this.pendingBroadcasts.discardHash(account.id, network.chainId, hash);
      }

      throw error;
    }

    try {
      const result = await this.broadcast(signed, network);

      // Committed with the shared sequence, so no other tx of the record can commit. A tx only
      // accepted into the mempool keeps the record for reconcilePending.
      if (result.committed) {
        this.pendingBroadcasts.remove(account.id, network.chainId, hash);

        // The pinned sequence is now used, so no record pinned to it can still commit.
        if (pin) {
          this.pendingBroadcasts.list(account.id, network.chainId)
            .filter(record => record.sequence === pin.sequence)
            .forEach(record => this.pendingBroadcasts.remove(account.id, network.chainId, record.hashes[0]));
        }
      }

      return result;
    }
    catch (error) {
      if (error instanceof TransactionPendingError) {
        throw error;
      }

      // A rejected re-send of an already tracked tx says nothing about the earlier broadcast of it.
      if (error instanceof AppError) {
        if (!alreadyTracked) {
          this.pendingBroadcasts.discardHash(account.id, network.chainId, hash);
        }

        throw error;
      }

      // Not a classified rejection, so the node may still have received it.
      throw new TransactionPendingError(hash, undefined, { cause: error });
    }
  }

  // Checks every record of the account and chain on its own: by its hashes, then by the signer
  // sequence, since once the chain moved past it without any of its hashes none can be included.
  async reconcilePending(account: Account, network: Network): Promise<PendingReconciliation> {
    const records = this.pendingBroadcasts.list(account.id, network.chainId);

    if (records.length === 0) {
      return { status: 'none', settled: [] };
    }

    const outcomes = new Map<string, RecordOutcome>();
    const unfound: PendingBroadcastRecord[] = [];

    for (const record of records) {
      const found = await this.findAny(record, network).catch(() => null);

      if (found === null) {
        outcomes.set(record.id, { status: 'pending' });
      }
      else if (found) {
        outcomes.set(record.id, this.resolve(record, found));
      }
      else {
        unfound.push(record);
      }
    }

    if (unfound.length > 0) {
      const sequence = await this.readSequence(account, network);

      for (const record of unfound) {
        outcomes.set(record.id, sequence === undefined ? { status: 'pending' } : await this.reconcileBySequence(record, sequence, network));
      }
    }

    const settled = records.flatMap((record) => {
      const outcome = outcomes.get(record.id);

      return outcome && 'id' in outcome ? [outcome] : [];
    });

    if (settled.length > 0) {
      this.settlements.publish({ accountId: account.id, chainId: network.chainId, settled });
    }

    const remaining = this.pendingBroadcasts.list(account.id, network.chainId);

    if (remaining.length === 0) {
      return { status: 'none', settled };
    }

    // Several unsent records stop the chain from advancing, so they would never settle on their own. A
    // replacement is safe when all are pinned to the current sequence: whichever tx takes it, the rest can't.
    const first = outcomes.get(remaining[0].id);
    const sequence = first?.status === 'replaceable' ? first.sequence : undefined;
    // Each verdict covers only the hashes it looked up: a record whose hashes changed meanwhile was never judged.
    const replaceable = sequence !== undefined && remaining.every((record) => {
      const outcome = outcomes.get(record.id);
      const checked = records.find(item => item.id === record.id);

      return outcome?.status === 'replaceable' && outcome.sequence === sequence && record.sequence === sequence
        && checked !== undefined && sameHashes(checked, record);
    });

    // The target is the records the verdict covers, so a review offered by it replaces only these.
    return replaceable ? { status: 'replaceable', target: this.replacementTarget(account, network), settled } : { status: 'pending', settled };
  }

  // Undefined on an RPC error, which keeps every unfound record pending.
  private async readSequence(account: Account, network: Network): Promise<string | undefined> {
    try {
      return await this.chainRegistry.forNetwork(network).getAccountSequence(this.accountService.getAddress(account, network), network);
    }
    catch {
      return undefined;
    }
  }

  private async reconcileBySequence(record: PendingBroadcastRecord, sequence: string, network: Network): Promise<RecordOutcome> {
    try {
      // A tx that committed between the lookup and the sequence read shows up now.
      const late = await this.findAny(record, network);

      if (late) {
        return this.resolve(record, late);
      }
    }
    catch {
      return { status: 'pending' };
    }

    const current = this.pendingBroadcasts.list(record.accountId, record.chainId).find(item => item.id === record.id);

    // A replacement may have been appended meanwhile; its hash was not looked up.
    if (!current || !sameRecord(current, record)) {
      return { status: 'pending' };
    }

    // Legacy record: its tx used some sequence <= the current one, and a smaller one is already
    // consumed (its hash was not found), so the current sequence is a safe bound to pin and compare.
    if (record.sequence === undefined) {
      this.pendingBroadcasts.update({ ...record, sequence });
      return { status: 'replaceable', sequence };
    }

    const onChain = BigInt(sequence);
    const recorded = BigInt(record.sequence);

    if (onChain > recorded) {
      return this.pendingBroadcasts.remove(record.accountId, record.chainId, record.hashes[0])
        ? { id: record.id, status: 'not_included' }
        : { status: 'pending' };
    }

    return onChain === recorded ? { status: 'replaceable', sequence } : { status: 'pending' };
  }

  private async findAny(record: PendingBroadcastRecord, network: Network): Promise<{ hash: string; status: NonNullable<TransactionLookup> } | undefined> {
    const chain = this.chainRegistry.forNetwork(network);

    for (const hash of record.hashes) {
      const status = await chain.findTransaction(hash, network);

      if (status) {
        return { hash, status };
      }
    }

    return undefined;
  }

  // Reported only by the call that removed the record, so concurrent reconciles do not report it twice.
  private resolve(record: PendingBroadcastRecord, found: { hash: string; status: NonNullable<TransactionLookup> }): RecordOutcome {
    return this.pendingBroadcasts.remove(record.accountId, record.chainId, found.hash)
      ? { id: record.id, ...found }
      : { status: 'pending' };
  }

  // The records a replacement may replace; signAndBroadcast then replaces only these, unchanged.
  // Needs every record pinned to one sequence; signing checks it against the chain.
  replacementTarget(account: Account, network: Network): ReplacementTarget {
    const records = this.pendingBroadcasts.list(account.id, network.chainId);
    const [first] = records;

    if (!first) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_RESOLVED_MESSAGE);
    }

    if (first.sequence === undefined || records.some(record => record.sequence !== first.sequence)) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_PENDING_MESSAGE);
    }

    const accountNumber = records.find(record => record.accountNumber !== undefined)?.accountNumber;

    return { accountId: account.id, chainId: network.chainId, records, pin: { sequence: first.sequence, accountNumber } };
  }

  // Returns the target while the account and chain still hold exactly its records (e.g. once a review is
  // prepared), and throws otherwise.
  verifyReplacement(target: ReplacementTarget | undefined, account: Account, network: Network): ReplacementTarget | undefined {
    if (target) {
      this.assertReplacing(target, account, network, this.pendingBroadcasts.list(account.id, network.chainId));
    }

    return target;
  }

  private assertReplacing(target: ReplacementTarget, account: Account, network: Network, current: PendingBroadcastRecord[]): void {
    if (target.accountId !== account.id || target.chainId !== network.chainId) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_RESOLVED_MESSAGE);
    }

    if (!sameRecords(current, target.records)) {
      // Only settled records gone: a new review may find nothing left to replace. Anything new stays blocked.
      const onlyRemoved = current.every(record => target.records.some(item => item.id === record.id && sameRecord(item, record)));

      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, onlyRemoved ? PREVIOUS_TRANSACTION_RESOLVED_MESSAGE : PREVIOUS_TRANSACTION_PENDING_MESSAGE);
    }
  }

  // Public so a flow can refuse before its own slow reads, not only when signing.
  assertNoPendingBroadcast(account: Account, network: Network): void {
    if (this.pendingBroadcasts.list(account.id, network.chainId).length > 0) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PREVIOUS_TRANSACTION_PENDING_MESSAGE);
    }
  }
}

const sameHashes = (a: PendingBroadcastRecord, b: PendingBroadcastRecord): boolean =>
  a.hashes.length === b.hashes.length && a.hashes.every((hash, index) => hash === b.hashes[index]);

const sameRecord = (a: PendingBroadcastRecord, b: PendingBroadcastRecord): boolean => a.sequence === b.sequence && sameHashes(a, b);

const sameRecords = (current: PendingBroadcastRecord[], snapshot: PendingBroadcastRecord[]): boolean =>
  current.length === snapshot.length && snapshot.every(record => current.some(item => item.id === record.id && sameRecord(item, record)));

export const sameReplacementTarget = (a: ReplacementTarget | undefined, b: ReplacementTarget | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.accountId === b.accountId && a.chainId === b.chainId
    && a.pin.sequence === b.pin.sequence && a.pin.accountNumber === b.pin.accountNumber && sameRecords(a.records, b.records));
