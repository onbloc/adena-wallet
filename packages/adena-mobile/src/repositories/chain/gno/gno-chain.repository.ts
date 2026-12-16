import { ripemd160, Secp256k1, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBase64, toBech32, toHex } from '@cosmjs/encoding';
import { KeySigner, SessionNotFoundError, TM2Error, TransactionEndpoint, Tx } from '@gnolang/tm2-js-client';

import { AppError, AppErrorCode, PINNED_SEQUENCE_MISMATCH_MESSAGE, TransactionPendingError } from '../../../core/errors';
import { TokenBalance } from '../../../domain/account';
import { FeeEstimate, GNO_FEE_POLICY } from '../../../domain/fee';
import { ChainFamily, Network } from '../../../domain/network';
import {
  BroadcastResult,
  MessageKind,
  MessageSourceFile,
  MessageSummary,
  MessageTransfer,
  SignedTransaction,
  SignerSequence,
  TransactionDraft,
  TransactionFee,
  TransactionLookup,
  TransactionStatus,
} from '../../../domain/transaction';
import { BUILT_IN_NETWORKS } from '../../../resources';
import { isValidAddress, normalizeAddress } from '../../../utils/address';
import { formatTokenAmount, parseCoin } from '../../../utils/amount';
import { BigNumber } from '../../../utils/big-number';
import { ChainRepository, SigningKey, SimulationSigner } from '../chain-repository';
import { parseGnoMessages } from './gno-message-parser';
import { GnoMemPackage, GnoMessage, GnoMessageType, VmCallValue } from './gno-messages';
import { DEFAULT_GNO_BROADCAST_TIMEOUT_MS, GnoProvider, GnoProviderFactory, withTimeout } from './gno-provider';
import { buildIife, decodeGoString, gnoLiteral, parseQEvalResult } from './gno-qeval';
import {
  decodeGnoSessionAccount,
  GnoSessionAccount,
  GnoSessionIssueInput,
  GnoSessionRevokeInput,
  invalidSessionRequest,
  isPositiveSessionCoin,
  isSessionLive,
  isSessionRealmRoute,
  validateSessionIssue,
  validateSessionPublicKey,
} from './gno-session';
import { requiresSignedSimulation, simulateGnoTx, staticCodeGasUsed } from './gno-simulation';
import {
  buildGnoSignBytes,
  buildGnoTxSignature,
  buildSimulationGnoTx,
  buildUnsignedGnoTx,
  feeSizeHeadroomBytes,
} from './gno-tx-encoder';

export interface GnoFeePolicy {
  // Gno default gas price: 1ugnot per 1000 gas.
  defaultGasPrice: { amount: number; gas: number };
  // Probe budget when the node's Block.MaxGas cannot be read.
  simulationGasWanted: string;
  // Probe budget when Block.MaxGas is -1 (unbounded); tm2's default block limit.
  unboundedSimulationGasWanted: string;
  // auth param TxSizeCostPerByte (tm2 default 10).
  txSizeCostPerByte: number;
}

export const DEFAULT_GNO_FEE_POLICY: GnoFeePolicy = {
  defaultGasPrice: { amount: 1, gas: 1000 },
  simulationGasWanted: '100000000',
  unboundedSimulationGasWanted: '3000000000',
  txSizeCostPerByte: 10,
};

// An RPC endpoint allowed to receive a signed simulation probe for its chain.
export interface SignedSimulationEndpoint {
  chainId: string;
  rpcUrl: string;
}

const endpointKey = (chainId: string, rpcUrl: string): string => `${chainId}|${rpcUrl.trim().replace(/\/+$/, '')}`;

export interface GnoSignedProbeOptions {
  signedSimulationEndpoints?: readonly SignedSimulationEndpoint[];
  // Transport for signed probes that refuses redirects; without one, no probe is signed.
  signedProbeProviderFactory?: GnoProviderFactory;
}

// Only the RPC the app ships and connects to for each chain; any other endpoint never gets a signed tx before approval.
export const BUILT_IN_SIGNED_SIMULATION_ENDPOINTS: readonly SignedSimulationEndpoint[] = Object.freeze(BUILT_IN_NETWORKS
  .filter(network => network.family === ChainFamily.GNO)
  .map(({ chainId, rpcUrl }) => Object.freeze({ chainId, rpcUrl })));

const decodeAbciData = (data: string | null): string => {
  if (!data) {
    return '';
  }

  const text = new TextDecoder().decode(fromBase64(data));

  try {
    const parsed = JSON.parse(text);

    return typeof parsed === 'string' ? parsed : text;
  }
  catch {
    return text;
  }
};

// One argument per line and JSON-quoted, so commas or spaces inside an argument stay unambiguous.
const formatArgs = (args: string[] | null): string =>
  args?.length ? args.map((arg, index) => `${index + 1}. ${JSON.stringify(arg)}`).join('\n') : '-';

const sourceFiles = (pkg: GnoMemPackage): MessageSourceFile[] => pkg.files.map(file => ({ name: file.name, body: file.body }));

const UINT = /^\d+$/;

// "<domain>/r/..." and "<domain>/p/..." anywhere in the text, so no quoting style or ":"-joined route hides one.
const PACKAGE_PATH = /[\w-]+(?:\.[\w-]+)+\/[rp]\/[\w-]+(?:[./][\w-]+)*/g;

// Package paths a message reaches beyond its own, for the realm policy.
const packagePathsIn = (texts: string[]): string[] => [...new Set(texts.flatMap(text => text.match(PACKAGE_PATH) ?? []))];

const referencedPackages = (pkg: GnoMemPackage): string[] => packagePathsIn(pkg.files.map(file => file.body));

const withReferences = (references: string[]): { references?: string[] } => (references.length ? { references } : {});

const withTransfer = (transfer: MessageTransfer | undefined): { transfer?: MessageTransfer } => (transfer ? { transfer } : {});

const coinTransfer = (coins: string): MessageTransfer | undefined => {
  const coin = coins.includes(',') ? null : parseCoin(coins);

  return coin ? { amount: coin.amount, denom: coin.denom } : undefined;
};

// GRC20-style Transfer(to, amount) without attached coins; the token itself is resolved by the caller.
const tokenTransfer = ({ func, args, send, pkg_path }: VmCallValue): MessageTransfer | undefined =>
  (func === 'Transfer' && !send && args?.length === 2 && UINT.test(args[1]) ? { amount: args[1], tokenPath: pkg_path } : undefined);

const toNetworkError = (error: unknown): AppError =>
  error instanceof AppError ? error : new AppError(AppErrorCode.NETWORK_ERROR, (error as Error)?.message, { cause: error });

const toSimulationFailure = (error: unknown): AppError =>
  error instanceof AppError
    ? error
    : new AppError(AppErrorCode.TRANSACTION_FAILED, (error as Error)?.message ?? 'Transaction simulation failed', { cause: error });

// tm2 NoTxResultForHashError, relayed by the RPC client inside the JSON-RPC error text.
const isTxNotFound = (error: unknown): boolean => /could not find tx result for hash/i.test((error as Error)?.message ?? '');

const assertGnoChainId = async (provider: GnoProvider, expected: string): Promise<void> => {
  let chainId: string;

  try {
    chainId = (await provider.getStatus()).node_info.network;
  }
  catch (error) {
    throw toNetworkError(error);
  }

  if (chainId !== expected) {
    throw new AppError(AppErrorCode.NETWORK_MISMATCH, `Expected chain ${expected} but RPC reports ${chainId}`);
  }
};

const signGnoTxWithAccount = async (
  draft: TransactionDraft<GnoMessage>,
  signer: KeySigner,
  publicKey: Uint8Array,
  accountNumber: string,
  sequence: string,
  sessionAddress?: string,
): Promise<Tx> => {
  const tx = buildUnsignedGnoTx(draft.messages, draft.fee, draft.memo);
  const signBytes = buildGnoSignBytes(tx, draft.chainId, accountNumber, sequence);

  return { ...tx, signatures: [buildGnoTxSignature(publicKey, await signer.signData(signBytes), sessionAddress)] };
};

// Canonical name<->address store of gno.land usernames, deployed on every Gno network.
export const GNO_USERS_REALM = 'gno.land/r/sys/users';

// Only the user's current name or an alias resolves; deleted users read as not found.
export const buildResolveUsernameExpression = (username: string): string =>
  buildIife('string', [`d, _ := ResolveName(${gnoLiteral(username)})`, 'if d == nil { return "" }'], 'd.Addr().String()');

export class GnoChainRepository implements ChainRepository<GnoMessage> {
  readonly family = ChainFamily.GNO;

  private readonly signedSimulationEndpoints: Set<string>;

  private readonly signedProbeProviderFactory?: GnoProviderFactory;

  constructor(
    private readonly providerFactory: GnoProviderFactory,
    private readonly feePolicy: GnoFeePolicy = DEFAULT_GNO_FEE_POLICY,
    private readonly broadcastTimeoutMs = DEFAULT_GNO_BROADCAST_TIMEOUT_MS,
    { signedSimulationEndpoints = BUILT_IN_SIGNED_SIMULATION_ENDPOINTS, signedProbeProviderFactory }: GnoSignedProbeOptions = {},
  ) {
    this.signedSimulationEndpoints = new Set(signedSimulationEndpoints.map(({ chainId, rpcUrl }) => endpointKey(chainId, rpcUrl)));
    this.signedProbeProviderFactory = signedProbeProviderFactory;
  }

  private provider(network: Network): Promise<GnoProvider> {
    return this.providerFactory(network.rpcUrl);
  }

  deriveAddress(publicKey: Uint8Array, network: Network): string {
    return toBech32(network.addressPrefix, ripemd160(sha256(publicKey)));
  }

  isValidAddress(address: string, network: Network): boolean {
    return isValidAddress(address, network.addressPrefix);
  }

  normalizeAddress(address: string, network: Network): string | null {
    return normalizeAddress(address, network.addressPrefix);
  }

  async resolveUsername(username: string, network: Network): Promise<string | null> {
    let raw: string;

    try {
      raw = await (await this.provider(network)).evaluateExpression(GNO_USERS_REALM, buildResolveUsernameExpression(username));
    }
    catch (error) {
      // A chain answer (e.g. the realm is missing on a custom network) means no such user.
      if (error instanceof TM2Error) {
        return null;
      }

      throw toNetworkError(error);
    }

    const [value] = parseQEvalResult(raw);
    const address = value?.type === 'string' ? decodeGoString(value.value) : '';

    return normalizeAddress(address, network.addressPrefix);
  }

  async getChainId(network: Network): Promise<string> {
    try {
      const status = await (await this.provider(network)).getStatus();

      return status.node_info.network;
    }
    catch (error) {
      throw toNetworkError(error);
    }
  }

  async getNativeBalance(address: string, network: Network): Promise<TokenBalance> {
    const { denom, symbol, decimals } = network.nativeToken;

    try {
      const provider = await this.provider(network);
      const response = await provider.abciQuery({
        path: `bank/balances/${address}`,
        data: new Uint8Array(),
        height: 0,
        prove: false,
      });
      const coins = decodeAbciData(response.response.ResponseBase.Data);
      const coin = coins.split(',').map(parseCoin).find(parsed => parsed?.denom === denom);

      return { denom, symbol, decimals, amount: coin?.amount ?? '0' };
    }
    catch (error) {
      throw toNetworkError(error);
    }
  }

  parseMessages(raw: unknown[], signerAddress: string): GnoMessage[] {
    return parseGnoMessages(raw, signerAddress);
  }

  buildSessionIssueDraft(input: GnoSessionIssueInput, network: Network): TransactionDraft<GnoMessage> {
    this.validateSessionAddress(input.masterAddress, network);
    validateSessionPublicKey(input.publicKey);
    validateSessionIssue(input, network.nativeToken.denom);

    if (this.deriveAddress(input.publicKey, network) === input.masterAddress) {
      invalidSessionRequest('Session key must differ from the master key');
    }

    return this.sessionDraft(network, input.fee, {
      type: GnoMessageType.AUTH_CREATE_SESSION,
      value: {
        creator: input.masterAddress,
        session_key: input.publicKey.slice(),
        expires_at: input.expiresAt,
        allow_paths: [...input.allowPaths],
        spend_limit: input.spendLimit,
      },
    });
  }

  buildSessionRevokeDraft(input: GnoSessionRevokeInput, network: Network): TransactionDraft<GnoMessage> {
    this.validateSessionAddress(input.masterAddress, network);
    validateSessionPublicKey(input.publicKey);

    if (this.deriveAddress(input.publicKey, network) !== input.sessionAddress) {
      invalidSessionRequest('Session address does not match the session public key');
    }

    return this.sessionDraft(network, input.fee, {
      type: GnoMessageType.AUTH_REVOKE_SESSION,
      value: { creator: input.masterAddress, session_key: input.publicKey.slice() },
    });
  }

  private sessionDraft(network: Network, fee: TransactionFee, message: GnoMessage): TransactionDraft<GnoMessage> {
    return { networkId: network.id, chainId: network.chainId, memo: '', fee: { ...fee }, messages: [message] };
  }

  private validateSessionAddress(address: string, network: Network): void {
    if (!this.isValidAddress(address, network)) {
      invalidSessionRequest('Invalid address for this Gno network');
    }
  }

  async getSessionAccount(masterAddress: string, sessionAddress: string, network: Network): Promise<GnoSessionAccount | null> {
    this.validateSessionAddress(masterAddress, network);
    this.validateSessionAddress(sessionAddress, network);

    const provider = await this.provider(network).catch((error) => {
      throw toNetworkError(error);
    });

    // An absent account is meaningful only on the chain that issued it.
    await assertGnoChainId(provider, network.chainId);

    try {
      const { response: { ResponseBase: { Data } } } = await provider.abciQuery({
        path: `auth/accounts/${masterAddress}/session/${sessionAddress}`,
        data: new Uint8Array(),
        height: 0,
        prove: false,
      });

      if (Data === null || Data === '') {
        return null;
      }

      const raw: unknown = JSON.parse(new TextDecoder().decode(fromBase64(Data)));

      if (raw === null) {
        return null;
      }

      const session = decodeGnoSessionAccount(raw);

      if (session.masterAddress !== masterAddress || session.sessionAddress !== sessionAddress
        || this.deriveAddress(session.publicKey, network) !== sessionAddress) {
        throw new AppError(AppErrorCode.NETWORK_ERROR, 'Gno session account does not match the requested identity');
      }

      return session;
    }
    catch (error) {
      if (error instanceof SessionNotFoundError) {
        return null;
      }

      throw toNetworkError(error);
    }
  }

  private validateSessionCall(
    draft: TransactionDraft<GnoMessage>,
    session: GnoSessionAccount,
    network: Network,
    phase: 'estimate' | 'final',
  ): void {
    if (draft.chainId !== network.chainId || draft.networkId !== network.id) {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, 'Session transaction does not match the selected Gno network');
    }

    const [message] = draft.messages;

    if (draft.messages.length !== 1 || message?.type !== GnoMessageType.VM_CALL) {
      return invalidSessionRequest('A session can sign only one realm call');
    }

    if (message.value.caller !== session.masterAddress) {
      invalidSessionRequest('Realm call caller does not match the session master');
    }

    const route = `vm/exec:${message.value.pkg_path}`;

    if (!isSessionRealmRoute(route) || !session.allowPaths.includes(route)) {
      invalidSessionRequest('Realm call is outside the exact session scope');
    }

    if (session.spendPeriod !== '0' || !isSessionLive(session.expiresAt)) {
      invalidSessionRequest('Session must be unexpired and use a non-resetting spending limit');
    }

    if (message.value.send !== '') {
      invalidSessionRequest('Onyx session calls cannot attach coins');
    }

    // Empty/zero means the chain default, not zero storage spend. Sign only an
    // explicit positive cap so state changes cannot raise the reviewed outflow.
    const { max_deposit: maxDeposit } = message.value;

    if ((phase === 'final' || maxDeposit !== '') && !isPositiveSessionCoin(maxDeposit, network.nativeToken.denom)) {
      invalidSessionRequest('Session call requires an explicit positive storage deposit cap');
    }
  }

  async signSessionCall(
    draft: TransactionDraft<GnoMessage>,
    key: SigningKey,
    session: GnoSessionAccount,
    network: Network,
  ): Promise<SignedTransaction> {
    this.validateSessionCall(draft, session, network, 'final');

    const { accountNumber, sequence, sessionAddress } = session;
    const publicKey = Secp256k1.compressPubkey(Secp256k1.makeKeypair(key.privateKey).pubkey);

    if (publicKey.length !== session.publicKey.length || !publicKey.every((byte, index) => byte === session.publicKey[index])
      || this.deriveAddress(publicKey, network) !== sessionAddress) {
      return invalidSessionRequest('Signing key does not match the on-chain session');
    }

    // Use the supplied fresh session account, not the master account. No RPC operation
    // needs access to the biometric-unlocked key.
    const signer = new KeySigner(key.privateKey, publicKey, network.addressPrefix);
    const tx = await signGnoTxWithAccount(draft, signer, publicKey, accountNumber, sequence, sessionAddress);

    return { encoded: toBase64(Tx.encode(tx).finish()), accountNumber, sequence };
  }

  async estimateSessionCallFee(draft: TransactionDraft<GnoMessage>, session: GnoSessionAccount, network: Network): Promise<FeeEstimate> {
    this.validateSessionCall(draft, session, network, 'estimate');

    return this.estimateGnoFee(draft, { publicKey: session.publicKey }, network, session.sessionAddress);
  }

  async preflightSessionCall(draft: TransactionDraft<GnoMessage>, session: GnoSessionAccount, network: Network): Promise<void> {
    this.validateSessionCall(draft, session, network, 'final');

    const provider = await this.provider(network).catch((error) => {
      throw toNetworkError(error);
    });

    await assertGnoChainId(provider, draft.chainId);

    // A session-aware simulation accounts for actual storage outflow as well
    // as the final transaction fee. Never send a valid session signature to simulate.
    const tx = buildSimulationGnoTx(draft.messages, draft.fee, draft.memo, session.publicKey, session.sessionAddress);

    await simulateGnoTx(provider, tx, network.nativeToken.denom).catch((error) => {
      throw toSimulationFailure(error);
    });
  }

  describeMessages(messages: GnoMessage[], network: Network): MessageSummary[] {
    const { denom, symbol, decimals } = network.nativeToken;
    const formatCoins = (coins: string): string =>
      coins
        ? coins.split(',').map((coin) => {
            const parsed = parseCoin(coin);

            return parsed?.denom === denom ? `${formatTokenAmount(parsed.amount, decimals)} ${symbol}` : coin;
          }).join(', ')
        : `0 ${symbol}`;

    // The storage deposit cap is spendable too, so it is shown whenever the message sets one.
    const maxDeposit = (coins: string): { label: string; value: string }[] =>
      coins ? [{ label: 'Max deposit', value: formatCoins(coins) }] : [];

    return messages.map((message) => {
      switch (message.type) {
        case GnoMessageType.BANK_MSG_SEND:
          return {
            title: 'Transfer',
            details: [
              { label: 'To', value: message.value.to_address },
              { label: 'Amount', value: formatCoins(message.value.amount) },
            ],
            kind: MessageKind.TRANSFER,
            recipient: message.value.to_address,
            ...withTransfer(coinTransfer(message.value.amount)),
          };
        case GnoMessageType.VM_CALL: {
          const transfer = tokenTransfer(message.value);

          return {
            title: 'Call',
            details: [
              { label: 'Package', value: message.value.pkg_path },
              { label: 'Function', value: message.value.func },
              { label: 'Arguments', value: formatArgs(message.value.args) },
              { label: 'Send', value: formatCoins(message.value.send) },
              ...maxDeposit(message.value.max_deposit),
            ],
            kind: MessageKind.CALL,
            packagePath: message.value.pkg_path,
            ...withReferences(packagePathsIn(message.value.args ?? [])),
            ...(transfer && message.value.args ? { transfer, recipient: message.value.args[0] } : {}),
          };
        }

        case GnoMessageType.AUTH_CREATE_SESSION:
          return {
            title: 'Create session',
            details: [
              { label: 'Master account', value: message.value.creator },
              { label: 'Session account', value: this.deriveAddress(message.value.session_key, network) },
              { label: 'Allowed realms', value: message.value.allow_paths.join('\n') },
              { label: 'Lifetime spending limit', value: formatCoins(message.value.spend_limit) },
              { label: 'Expires', value: new Date(message.value.expires_at * 1000).toISOString() },
            ],
          };
        case GnoMessageType.AUTH_REVOKE_SESSION:
          return {
            title: 'Revoke session',
            details: [
              { label: 'Master account', value: message.value.creator },
              { label: 'Session account', value: this.deriveAddress(message.value.session_key, network) },
            ],
          };
        case GnoMessageType.VM_ADDPKG:
          return {
            title: 'Add package',
            details: [
              { label: 'Package', value: message.value.package.path },
              { label: 'Files', value: String(message.value.package.files.length) },
              { label: 'Send', value: formatCoins(message.value.send) },
              ...maxDeposit(message.value.max_deposit),
            ],
            code: sourceFiles(message.value.package),
            warning: 'This publishes the code below on chain under your address. Review every file.',
            kind: MessageKind.ADD_PACKAGE,
            packagePath: message.value.package.path,
            references: referencedPackages(message.value.package),
          };
        case GnoMessageType.VM_RUN:
          return {
            title: 'Run',
            details: [
              { label: 'Files', value: message.value.package.files.map(file => file.name).join(', ') },
              { label: 'Send', value: formatCoins(message.value.send) },
              ...maxDeposit(message.value.max_deposit),
            ],
            code: sourceFiles(message.value.package),
            warning: 'This runs code with your account\'s permissions. It can move your funds and act as you. Review every file.',
            kind: MessageKind.RUN,
            ...(message.value.package.path ? { packagePath: message.value.package.path } : {}),
            references: referencedPackages(message.value.package),
          };
      }
    });
  }

  estimateFee(draft: TransactionDraft<GnoMessage>, signer: SimulationSigner, network: Network): Promise<FeeEstimate> {
    return this.estimateGnoFee(draft, signer, network);
  }

  private async estimateGnoFee(
    draft: TransactionDraft<GnoMessage>,
    signer: SimulationSigner,
    network: Network,
    sessionAddress?: string,
  ): Promise<FeeEstimate> {
    // Read once: the trust check below covers exactly the endpoint the probe is sent to.
    const rpcUrl = network.rpcUrl;
    const signed = requiresSignedSimulation(draft.messages);

    if (signed && !signer.withKey && signer.requireSimulation) {
      throw new AppError(AppErrorCode.UNSUPPORTED_MESSAGE, 'This transaction needs a signature to estimate its fee, so it cannot be reviewed without signing first.');
    }

    const provider = await this.providerFactory(rpcUrl).catch((error) => {
      throw toNetworkError(error);
    });
    const chainPrice = await provider.getGasPrice().catch(() => null);
    const gasPrice = chainPrice ?? this.feePolicy.defaultGasPrice;
    const denom = network.nativeToken.denom;
    // An unsigned read; the block limit caps every fee tier, static estimates included.
    const maxGas = await this.blockMaxGas(provider);
    const maxGasWanted = maxGas !== undefined && maxGas > 0n ? maxGas : undefined;
    // An absent deposit was not measured, which is not the same as a zero deposit.
    const toEstimate = (gasUsed: bigint, storageDeposit?: string): FeeEstimate => ({
      gasUsed: gasUsed.toString(),
      ...(storageDeposit === undefined ? { storageDepositUnknown: true } : { storageDeposit }),
      gasPrice: new BigNumber(gasPrice.amount).dividedBy(gasPrice.gas).toFixed(),
      denom: network.feeToken.denom,
      policy: GNO_FEE_POLICY,
      ...(maxGasWanted === undefined ? {} : { maxGasWanted: maxGasWanted.toString() }),
    });

    // Code-bearing messages are only simulated with a real signature, which goes to built-in endpoints only and never
    // follows a redirect. Without a key (locked overlay session), that transport or on any other RPC, the static table stands in.
    const probeProviderFactory = this.signedProbeProviderFactory;

    if (signed && (!signer.withKey || !probeProviderFactory || !this.signedSimulationEndpoints.has(endpointKey(draft.chainId, rpcUrl)))) {
      const staticGasUsed = staticCodeGasUsed(draft.messages);

      // The table is a budget, not a measurement, and no tx may use more than the block allows.
      return toEstimate(maxGasWanted !== undefined && staticGasUsed > maxGasWanted ? maxGasWanted : staticGasUsed);
    }

    // 1ugnot over the whole block gas: nodes with a gas price keep it out of the mempool, but only the
    // endpoint check above keeps the signed probe away from untrusted RPCs.
    const probeFee: TransactionFee = { gasWanted: this.simulationGasWanted(maxGas), gasFee: `1${denom}` };

    try {
      const simulator = signed && probeProviderFactory ? await probeProviderFactory(rpcUrl) : provider;
      const tx = signed && signer.withKey
        ? await signer.withKey(async key => (await this.signGnoTx(provider, { ...draft, fee: probeFee }, key, network)).tx)
        : buildSimulationGnoTx(draft.messages, probeFee, draft.memo, signer.publicKey, sessionAddress);
      const simulation = await simulateGnoTx(simulator, tx, denom);
      // The final fee can encode longer than the probe fee, and tx bytes are charged as gas.
      const sizeHeadroom = BigInt(feeSizeHeadroomBytes(probeFee, network.feeToken.denom) * this.feePolicy.txSizeCostPerByte);

      return toEstimate(simulation.gasUsed + sizeHeadroom, simulation.storageDeposit);
    }
    catch (error) {
      throw toSimulationFailure(error);
    }
  }

  // Block.MaxGas (-1 when unbounded), or undefined when it cannot be read.
  private async blockMaxGas(provider: GnoProvider): Promise<bigint | undefined> {
    try {
      const params = await provider.getConsensusParams(await provider.getBlockNumber());

      return BigInt(params.consensus_params.Block.MaxGas);
    }
    catch {
      return undefined;
    }
  }

  // Gno rejects a probe whose gas_wanted exceeds the block's MaxGas, even when simulating.
  private simulationGasWanted(maxGas: bigint | undefined): string {
    if (maxGas === -1n) {
      return this.feePolicy.unboundedSimulationGasWanted;
    }

    return maxGas !== undefined && maxGas > 0n ? maxGas.toString() : this.feePolicy.simulationGasWanted;
  }

  // Signs with draft.chainId; Wallet.signTransaction would re-read the chain id from the RPC.
  private async signGnoTx(
    provider: GnoProvider,
    draft: TransactionDraft<GnoMessage>,
    key: SigningKey,
    network: Network,
    pin?: SignerSequence,
  ): Promise<{ tx: Tx; accountNumber: string; sequence: string }> {
    const publicKey = Secp256k1.compressPubkey((await Secp256k1.makeKeypair(key.privateKey)).pubkey);
    const signer = new KeySigner(key.privateKey, publicKey, network.addressPrefix);
    const { account_number: accountNumber, sequence } = (await provider.getAccount(await signer.getAddress())).BaseAccount;

    if (pin && (pin.sequence !== sequence || (pin.accountNumber !== undefined && pin.accountNumber !== accountNumber))) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PINNED_SEQUENCE_MISMATCH_MESSAGE);
    }

    const tx = await signGnoTxWithAccount(draft, signer, publicKey, accountNumber, sequence);

    return { tx, accountNumber, sequence };
  }

  async signTransaction(draft: TransactionDraft<GnoMessage>, key: SigningKey, network: Network, pin?: SignerSequence): Promise<SignedTransaction> {
    const provider = await this.provider(network).catch((error) => {
      throw toNetworkError(error);
    });

    await assertGnoChainId(provider, draft.chainId);

    try {
      const { tx, accountNumber, sequence } = await this.signGnoTx(provider, draft, key, network, pin);

      return { encoded: toBase64(Tx.encode(tx).finish()), accountNumber, sequence };
    }
    catch (error) {
      throw toNetworkError(error);
    }
  }

  transactionHash(signed: SignedTransaction): string {
    return gnoTxHash(signed);
  }

  async broadcastTransaction(signed: SignedTransaction, network: Network): Promise<BroadcastResult> {
    const provider = await this.provider(network).catch((error) => {
      throw toNetworkError(error);
    });

    try {
      // A node that never answers must not hold the send open; the timeout lands below as an unknown outcome.
      const result = await withTimeout(provider.sendTransaction(signed.encoded, TransactionEndpoint.BROADCAST_TX_COMMIT), this.broadcastTimeoutMs, 'sendTransaction');

      return { hash: result.hash, height: result.height, data: result.deliver_tx.ResponseBase.Data ?? undefined, committed: true };
    }
    catch (error) {
      // A TM2Error is the node's CheckTx/DeliverTx verdict; anything else (timeout, transport) leaves the outcome unknown.
      if (error instanceof TM2Error) {
        throw new AppError(AppErrorCode.TRANSACTION_FAILED, error.message || 'Broadcast failed', { cause: error });
      }

      throw new TransactionPendingError(gnoTxHash(signed), undefined, { cause: error });
    }
  }

  getTransactionStatus(hash: string, network: Network): Promise<TransactionStatus> {
    // Not indexed yet, or the node is unreachable.
    return this.findTransaction(hash, network).then(found => found ?? 'pending', () => 'pending');
  }

  async findTransaction(hash: string, network: Network): Promise<TransactionLookup> {
    try {
      const result = await (await this.provider(network)).getTransaction(hash);

      return result.tx_result.ResponseBase.Error ? 'failed' : 'committed';
    }
    catch (error) {
      if (isTxNotFound(error)) {
        return null;
      }

      throw toNetworkError(error);
    }
  }

  async getAccountSequence(address: string, network: Network): Promise<string> {
    try {
      const sequence = (await (await this.provider(network)).getAccount(address)).BaseAccount.sequence;

      if (!UINT.test(String(sequence))) {
        throw new AppError(AppErrorCode.NETWORK_ERROR, 'Unexpected account sequence');
      }

      return String(sequence);
    }
    catch (error) {
      throw toNetworkError(error);
    }
  }
}

// tm2 tx hash: sha256 of the encoded tx, hex like the RPC reports it.
export const gnoTxHash = (signed: SignedTransaction): string => toHex(sha256(fromBase64(signed.encoded))).toUpperCase();
