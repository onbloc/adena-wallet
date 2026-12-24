import type { ScheduleTrigger, TransactionMessage } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import type { GnoProvider } from '@common/provider/gno/gno-provider';

import type { AiScheduleFailure, AiScheduleTerms, AiScheduleWait } from './ai-schedule';
import { fetchPrices, findPrice, isPriceMet } from './schedule-price';
import { marketFloor, quoteSwap, readAllowance, readBalance, swapMessage } from './schedule-swap';

/** A run that cannot succeed any more, which ends its schedule. */
export class ScheduleRunError extends Error {
  constructor(public readonly reason: AiScheduleFailure) {
    super(`The scheduled run was not made: ${reason}`);
    this.name = 'ScheduleRunError';
  }
}

/** Not now; the next check tries again. */
export class ScheduleWaitError extends Error {
  constructor(public readonly wait: AiScheduleWait) {
    super(`The scheduled run has to wait: ${wait}`);
    this.name = 'ScheduleWaitError';
  }
}

export interface TriggerCheck {
  met: boolean;
  /** Missing while the feed has none. */
  price?: string;
}

/** Decided by the wallet from the approved terms alone. */
export const checkTrigger = async (trigger: ScheduleTrigger, now: number): Promise<TriggerCheck> => {
  if (trigger.kind === 'interval') return { met: true };
  const price = findPrice(await fetchPrices(), trigger.asset, trigger.provider, now);
  return price === null ? { met: false } : { met: isPriceMet(trigger, price), price };
};

const min = (first: bigint, ...others: bigint[]): bigint =>
  others.reduce((least, value) => (value < least ? value : least), first);

/** The messages of one run, from the approved terms and what the chain says now. */
export const buildRun = async (
  provider: Pick<GnoProvider, 'evaluateFunction'>,
  { chainId, owner, action, maxDeposit, tokenCap }: Pick<AiScheduleTerms, 'chainId' | 'owner' | 'action' | 'maxDeposit' | 'tokenCap'>,
  now: number,
): Promise<TransactionMessage[]> => {
  if (action.kind === 'messages') return action.messages.map(message => limitDeposit(message, maxDeposit));

  const [balance, allowance] = await Promise.all([
    readBalance(provider, action.inputToken, owner),
    readAllowance(provider, action.inputToken, owner),
  ]);
  const cap = BigInt(tokenCap ?? 0);
  const amount = action.amount === 'all' ? min(balance, allowance, cap) : BigInt(action.amount);
  if (balance === BigInt(0) || balance < amount) throw new ScheduleRunError('no_balance');
  if (amount === BigInt(0) || allowance < amount || cap < amount) throw new ScheduleRunError('allowance_changed');
  const quoted = await quoteSwap(provider, action, amount);
  if (quoted === null) throw new ScheduleWaitError('no_quote');
  const floor = await marketFloor(provider, chainId, action, amount, now);
  if (floor === null || quoted < floor) throw new ScheduleWaitError('bad_rate');
  return [limitDeposit(swapMessage(owner, action, amount, quoted, floor, now), maxDeposit)];
};

/** Without a limit in it the chain would take its own, which is 100 GNOT. */
export const limitDeposit = (message: TransactionMessage, maxDeposit: number): TransactionMessage => {
  if (message.type !== '/vm.m_call') return message;
  const own = /^([1-9]\d*)ugnot$/.exec(message.value.max_deposit)?.[1];
  const limit = own ? min(BigInt(own), BigInt(maxDeposit)) : BigInt(maxDeposit);
  return { ...message, value: { ...message.value, max_deposit: `${limit}${GNOT_TOKEN.denom}` } };
};
