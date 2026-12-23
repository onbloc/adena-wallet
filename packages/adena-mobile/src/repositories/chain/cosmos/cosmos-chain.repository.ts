import { ripemd160, Secp256k1, sha256 } from '@cosmjs/crypto';
import { fromBase64, toBase64, toBech32, toHex } from '@cosmjs/encoding';

import { AppError, AppErrorCode, PINNED_SEQUENCE_MISMATCH_MESSAGE, TransactionPendingError } from '../../../core/errors';
import { isTransactionSigner } from '../../../crypto/signer';
import { TokenBalance } from '../../../domain/account';
import { COSMOS_FEE_POLICY, FeeEstimate } from '../../../domain/fee';
import { ChainFamily, Network } from '../../../domain/network';
import {
  BroadcastResult,
  MessageKind,
  MessageSummary,
  SignedTransaction,
  SignerSequence,
  TransactionDraft,
  TransactionLookup,
  TransactionStatus,
} from '../../../domain/transaction';
import { CosmosAccountInfo, CosmosLcdClient, CosmosTxRejectedError } from '../../../infrastructure/http/cosmos-lcd.client';
import { HttpStatusError } from '../../../infrastructure/http/http-client';
import { isValidAddress, normalizeAddress } from '../../../utils/address';
import { formatTokenAmount, parseCoin } from '../../../utils/amount';
import { BigNumber } from '../../../utils/big-number';
import { assertSecureRpcUrl } from '../../../utils/rpc-url';
import { ChainRepository, SigningKey, SimulationSigner } from '../chain-repository';
import { COSMOS_MSG_SEND_AMINO_TYPE, CosmosMessage } from './cosmos-messages';
import { encodeAuthInfo, encodeSignDoc, encodeTxBody, encodeTxRaw } from './cosmos-tx-encoder';

const ZERO_SIGNATURE = new Uint8Array(64);

export const HARDWARE_SIGNER_UNSUPPORTED_MESSAGE = 'Ledger accounts can sign on Gno networks only.';

const restUrlOf = (network: Network): string => {
  if (!network.restUrl) {
    throw new AppError(AppErrorCode.NETWORK_ERROR, `${network.networkName} has no REST endpoint`);
  }

  return network.restUrl;
};

interface CosmosFee {
  amount: { amount: string; denom: string }[];
  gas: string;
}

const toCosmosFee = (fee: { gasWanted: string; gasFee: string }): CosmosFee => {
  const coin = parseCoin(fee.gasFee);

  return { amount: coin ? [coin] : [], gas: fee.gasWanted };
};

const networkError = (error: unknown): AppError =>
  error instanceof AppError ? error : new AppError(AppErrorCode.NETWORK_ERROR, (error as Error)?.message, { cause: error });

// ABCI code 19: the tx is already in the mempool, so it may still commit.
const TX_IN_MEMPOOL_CACHE = 19;

// Only a CheckTx verdict or a client-side 4xx proves the tx was not accepted; transport errors leave it unknown.
const isDefinitiveRejection = (error: unknown): boolean => {
  if (error instanceof CosmosTxRejectedError) {
    return error.abciCode !== TX_IN_MEMPOOL_CACHE;
  }

  return error instanceof HttpStatusError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
};

// AtomOne (Cosmos SDK) signing over LCD REST with SIGN_MODE_DIRECT, like the extension's wallet sends.
export class CosmosChainRepository implements ChainRepository<CosmosMessage> {
  readonly family = ChainFamily.COSMOS;

  constructor(private readonly lcd: CosmosLcdClient) {}

  deriveAddress(publicKey: Uint8Array, network: Network): string {
    return toBech32(network.addressPrefix, ripemd160(sha256(publicKey)));
  }

  isValidAddress(address: string, network: Network): boolean {
    return isValidAddress(address, network.addressPrefix);
  }

  normalizeAddress(address: string, network: Network): string | null {
    return normalizeAddress(address, network.addressPrefix);
  }

  getChainId(network: Network): Promise<string> {
    return this.lcd.getNodeChainId(restUrlOf(network)).catch((error) => {
      throw networkError(error);
    });
  }

  async getNativeBalance(address: string, network: Network): Promise<TokenBalance> {
    const { denom, symbol, decimals } = network.nativeToken;
    const balances = await this.lcd.getBalances(restUrlOf(network), address).catch((error) => {
      throw networkError(error);
    });

    return { denom, symbol, decimals, amount: balances.find(coin => coin.denom === denom)?.amount ?? '0' };
  }

  // dApp requests for Cosmos chains are not supported over deep links yet.
  parseMessages(): CosmosMessage[] {
    throw new AppError(AppErrorCode.UNSUPPORTED_MESSAGE, 'Cosmos dApp requests are not supported');
  }

  describeMessages(messages: CosmosMessage[], network: Network): MessageSummary[] {
    return messages.map(message => ({
      title: 'Transfer',
      details: [
        { label: 'To', value: message.value.to_address },
        {
          label: 'Amount',
          value: message.value.amount.map((coin) => {
            const token = [network.nativeToken, network.feeToken].find(item => item.denom === coin.denom);

            return token ? `${formatTokenAmount(coin.amount, token.decimals)} ${token.symbol}` : `${coin.amount}${coin.denom}`;
          }).join(', '),
        },
      ],
      kind: MessageKind.TRANSFER,
      recipient: message.value.to_address,
      ...(message.value.amount.length === 1 ? { transfer: { amount: message.value.amount[0].amount, denom: message.value.amount[0].denom } } : {}),
    }));
  }

  private async resolveAccount(network: Network, address: string): Promise<CosmosAccountInfo> {
    return (await this.lcd.getAccount(restUrlOf(network), address)) ?? { accountNumber: '0', sequence: '0' };
  }

  async estimateFee(draft: TransactionDraft<CosmosMessage>, { publicKey }: SimulationSigner, network: Network): Promise<FeeEstimate> {
    const restUrl = restUrlOf(network);
    const feeDenom = network.feeToken.denom;
    const address = this.deriveAddress(publicKey, network);
    const { sequence } = await this.resolveAccount(network, address);
    // Simulation always declares DIRECT with a zero signature and the fallback fee as placeholder.
    const placeholder = { amount: [{ denom: feeDenom, amount: '0' }], gas: '200000' };
    const txBytes = encodeTxRaw(encodeTxBody(draft.messages, draft.memo), encodeAuthInfo(publicKey, sequence, placeholder), ZERO_SIGNATURE);

    let gasUsed: string;

    try {
      gasUsed = await this.lcd.simulate(restUrl, toBase64(txBytes));
    }
    catch (error) {
      throw new AppError(AppErrorCode.TRANSACTION_FAILED, (error as Error)?.message ?? 'Transaction simulation failed', { cause: error });
    }

    const prices = await this.lcd.getMinGasPrices(restUrl).catch(() => []);
    const gasPrice = prices.find(price => price.denom === feeDenom)?.amount ?? network.fallbackGasPrice;

    if (!gasPrice) {
      throw new AppError(AppErrorCode.NETWORK_ERROR, `No minimum gas price for ${feeDenom}`);
    }

    return { gasUsed, gasPrice: new BigNumber(gasPrice).toFixed(), denom: feeDenom, policy: COSMOS_FEE_POLICY };
  }

  async signTransaction(draft: TransactionDraft<CosmosMessage>, key: SigningKey, network: Network, pin?: SignerSequence, beforeSign?: () => void): Promise<SignedTransaction> {
    // Txs here are signed in SIGN_MODE_DIRECT, which the Ledger Cosmos app does not sign over this path.
    if (isTransactionSigner(key)) {
      throw new AppError(AppErrorCode.UNSUPPORTED_NETWORK, HARDWARE_SIGNER_UNSUPPORTED_MESSAGE);
    }

    const chainId = await this.getChainId(network);

    if (chainId !== draft.chainId) {
      throw new AppError(AppErrorCode.NETWORK_MISMATCH, `Expected chain ${draft.chainId} but the node reports ${chainId}`);
    }

    if (draft.messages.some(message => message.type !== COSMOS_MSG_SEND_AMINO_TYPE)) {
      throw new AppError(AppErrorCode.UNSUPPORTED_MESSAGE, 'Only bank transfers are supported on this chain');
    }

    const { accountNumber, sequence } = await this.resolveAccount(network, this.deriveAddress(key.publicKey, network));

    if (pin && (pin.sequence !== sequence || (pin.accountNumber !== undefined && pin.accountNumber !== accountNumber))) {
      throw new AppError(AppErrorCode.PREVIOUS_TRANSACTION_PENDING, PINNED_SEQUENCE_MISMATCH_MESSAGE);
    }

    const bodyBytes = encodeTxBody(draft.messages, draft.memo);
    const authInfoBytes = encodeAuthInfo(key.publicKey, sequence, toCosmosFee(draft.fee));
    const signBytes = encodeSignDoc(bodyBytes, authInfoBytes, draft.chainId, accountNumber);

    beforeSign?.();
    const signature = await Secp256k1.createSignature(sha256(signBytes), key.privateKey);
    const txBytes = encodeTxRaw(bodyBytes, authInfoBytes, new Uint8Array([...signature.r(32), ...signature.s(32)]));

    return { encoded: toBase64(txBytes), accountNumber, sequence };
  }

  transactionHash(signed: SignedTransaction): string {
    return cosmosTxHash(signed);
  }

  // BROADCAST_MODE_SYNC: success only means the tx passed CheckTx, so it is reported as not committed yet.
  async broadcastTransaction(signed: SignedTransaction, network: Network): Promise<BroadcastResult> {
    const restUrl = restUrlOf(network);
    const hash = cosmosTxHash(signed);

    // Outside the try: nothing is sent, so this is not an unknown outcome.
    assertSecureRpcUrl(restUrl);

    try {
      const result = await this.lcd.broadcastSync(restUrl, signed.encoded);

      return { hash: result.txhash || hash, height: result.height, committed: false };
    }
    catch (error) {
      if (isDefinitiveRejection(error)) {
        throw error instanceof AppError ? error : new AppError(AppErrorCode.TRANSACTION_FAILED, (error as Error)?.message, { cause: error });
      }

      throw new TransactionPendingError(hash, undefined, { cause: error });
    }
  }

  getTransactionStatus(hash: string, network: Network): Promise<TransactionStatus> {
    return this.findTransaction(hash, network).then(found => found ?? 'pending', () => 'pending');
  }

  async findTransaction(hash: string, network: Network): Promise<TransactionLookup> {
    const tx = await this.lcd.getTx(restUrlOf(network), hash).catch((error) => {
      throw networkError(error);
    });

    return tx === null ? null : tx.code === 0 ? 'committed' : 'failed';
  }

  async getAccountSequence(address: string, network: Network): Promise<string> {
    return (await this.resolveAccount(network, address).catch((error) => {
      throw networkError(error);
    })).sequence;
  }
}

// sha256 of the TxRaw bytes, uppercase hex like the LCD reports `txhash`.
export const cosmosTxHash = (signed: SignedTransaction): string => toHex(sha256(fromBase64(signed.encoded))).toUpperCase();
