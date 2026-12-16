import { AppError, AppErrorCode } from '../core/errors';
import { Account, isWatchAccount } from '../domain/account';
import { AiSwapProgress, AiSwapProposal, AiSwapStage } from '../domain/ai';
import { Network } from '../domain/network';
import { AI_SWAP_KEY_PREFIX } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';
import { toDisplayAmount } from '../utils/amount';
import { ActivityService } from './activity.service';
import { SwapService } from './swap.service';
import { TransactionService } from './transaction.service';

interface StoredFlow extends AiSwapProgress {
  proposal: AiSwapProposal;
  accountId: string;
  networkId: string;
  chainId: string;
}

interface SwapHandoff {
  id: string;
  stage: AiSwapStage;
  accountId: string;
  networkId: string;
  inputTokenId: string;
  outputTokenId: string;
  amount: string;
  amountInRaw?: string;
  minimumAmountOut?: string;
  exactOut?: { targetAmountOut: string; maximumAmountIn: string };
}

export class AiSwapService {
  private readonly listeners = new Set<() => void>();
  private revision = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return (): void => {
      this.listeners.delete(listener);
    };
  };

  getRevision = (): number => this.revision;

  constructor(
    private readonly swaps: SwapService,
    private readonly activity: ActivityService,
    private readonly transactions: TransactionService,
    private readonly storage: KeyValueStore,
    private readonly now = Date.now,
  ) {}

  getProgress(proposalId: string, accountId: string, network: Network): (AiSwapProgress & { proposal: AiSwapProposal }) | undefined {
    const flow = this.read(proposalId);

    return flow?.accountId === accountId && flow.networkId === network.id && flow.chainId === network.chainId ? flow : undefined;
  }

  canSubmit(id: string, stage: AiSwapStage, accountId: string, networkId: string): boolean {
    const flow = this.read(id);

    if (!flow || flow.accountId !== accountId || flow.networkId !== networkId) {
      return false;
    }

    return stage === 'swap'
      ? !flow.swap && this.now() < flow.proposal.expiresAt
      : Boolean(flow.unwrap && flow.swap?.status === 'committed' && flow.received && (!flow.withdrawal || flow.withdrawal.status === 'failed'));
  }

  async openSwap(proposal: AiSwapProposal, account: Account, network: Network, unwrap: boolean): Promise<SwapHandoff> {
    if (isWatchAccount(account) || proposal.expiresAt <= this.now() || (unwrap && !proposal.canUnwrap)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This swap can no longer be reviewed. Ask Chat for a fresh proposal.');
    }

    const tokens = await this.swaps.getTokens(network);
    const input = tokens.find(token => token.id === proposal.input.key);
    const output = tokens.find(token => token.id === proposal.output.key);
    const wrapper = this.swaps.getSwapConfig(network)?.wrappedNative;

    if (!input || !output || input.decimals !== proposal.input.decimals || output.decimals !== proposal.output.decimals
      || (unwrap && (output.id !== wrapper?.tokenPath || output.decimals !== network.nativeToken.decimals))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'The swap tokens don’t match this network. Ask Chat for a fresh proposal.');
    }

    const current = this.read(proposal.id);

    if (proposal.expiresAt <= this.now() || (current && (current.accountId !== account.id || current.networkId !== network.id || current.chainId !== network.chainId || current.swap))) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This swap is no longer available to review');
    }

    this.save(proposal.id, { proposal, accountId: account.id, networkId: network.id, chainId: network.chainId, unwrap });
    return {
      id: proposal.id,
      stage: 'swap',
      accountId: account.id,
      networkId: network.id,
      inputTokenId: input.id,
      outputTokenId: output.id,
      ...(proposal.exactOut
        ? {
            amount: toDisplayAmount(proposal.estimatedOut, output.decimals),
            exactOut: { targetAmountOut: proposal.estimatedOut, maximumAmountIn: proposal.exactOut.maximumIn },
          }
        : { amount: toDisplayAmount(proposal.amountIn, input.decimals), amountInRaw: proposal.amountIn }),
      minimumAmountOut: proposal.minimumOut,
    };
  }

  openUnwrap(id: string, account: Account, network: Network): SwapHandoff {
    const flow = this.read(id);
    const wrapper = this.swaps.getSwapConfig(network)?.wrappedNative;

    if (!flow?.received || flow.chainId !== network.chainId || flow.proposal.output.key !== wrapper?.tokenPath
      || !this.canSubmit(id, 'unwrap', account.id, network.id) || isWatchAccount(account)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'Wait for the confirmed WGNOT amount before unwrapping');
    }

    return {
      id,
      stage: 'unwrap',
      accountId: account.id,
      networkId: network.id,
      inputTokenId: wrapper.tokenPath,
      outputTokenId: network.nativeToken.id,
      amount: toDisplayAmount(flow.received, network.nativeToken.decimals),
      amountInRaw: flow.received,
    };
  }

  recordBroadcast(id: string, stage: AiSwapStage, hash: string): void {
    const flow = this.read(id);

    if (!flow || !this.canSubmit(id, stage, flow.accountId, flow.networkId)) {
      throw new AppError(AppErrorCode.INVALID_REQUEST, 'This swap step can no longer be submitted');
    }

    const key = stage === 'swap' ? 'swap' : 'withdrawal';

    this.save(id, { ...flow, [key]: { hash, status: 'pending' } });
  }

  recordFailure(id: string, stage: AiSwapStage, hash: string): void {
    const flow = this.read(id);
    const key = stage === 'swap' ? 'swap' : 'withdrawal';
    const tx = flow?.[key];

    if (flow && tx?.hash === hash && tx.status === 'pending') {
      this.save(id, { ...flow, [key]: { hash, status: 'failed' } });
    }
  }

  async refresh(id: string, accountId: string, network: Network): Promise<AiSwapProgress | undefined> {
    let flow = this.read(id);

    if (!flow || flow.accountId !== accountId || flow.networkId !== network.id || flow.chainId !== network.chainId) {
      return undefined;
    }

    const key = flow.withdrawal ? 'withdrawal' : 'swap';
    const tx = flow[key];

    if (tx?.status === 'pending') {
      const status = await this.transactions.getTransactionStatus(tx.hash, network);
      const current = this.read(id);

      if (!current || current[key]?.hash !== tx.hash || current[key]?.status !== 'pending') {
        return current;
      }

      flow = current;

      if (status !== 'pending') {
        flow = { ...flow, [key]: { hash: tx.hash, status } };
        this.save(id, flow);
      }
    }

    if (flow.unwrap && flow.swap?.status === 'committed' && !flow.received) {
      const hash = flow.swap.hash;
      const receipt = await this.activity.getSwap(hash, network);
      const received = receipt?.received;
      const current = this.read(id);

      if (!current || current.swap?.hash !== hash || current.received) {
        return current;
      }

      const { proposal } = current;
      const spent = receipt?.sent.value;

      if (receipt?.sent.denom === proposal.input.key
        && (proposal.exactOut
          ? spent !== undefined && /^[1-9]\d{0,18}$/.test(spent) && BigInt(spent) <= BigInt(proposal.exactOut.maximumIn)
          : spent === proposal.amountIn)
        && received?.denom === proposal.output.key && /^[1-9]\d{0,18}$/.test(received.value)
        && BigInt(received.value) >= BigInt(proposal.minimumOut) && BigInt(received.value) <= 9_223_372_036_854_775_807n) {
        flow = { ...current, received: received.value };
        this.save(id, flow);
      }
    }

    return flow;
  }

  removeAccount(accountId: string): void {
    for (const key of this.storage.getAllKeys()) {
      if (key.startsWith(AI_SWAP_KEY_PREFIX) && readJson<StoredFlow>(this.storage, key)?.accountId === accountId) {
        this.storage.remove(key);
      }
    }
  }

  private read(id: string): StoredFlow | undefined {
    return readJson<StoredFlow>(this.storage, `${AI_SWAP_KEY_PREFIX}${id}`);
  }

  private save(id: string, flow: StoredFlow): void {
    writeJson(this.storage, `${AI_SWAP_KEY_PREFIX}${id}`, flow);
    this.revision += 1;
    this.listeners.forEach(listener => listener());
  }
}
