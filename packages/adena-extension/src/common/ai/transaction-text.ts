import { InvalidRequestError, type TransactionRequest } from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import BigNumber from 'bignumber.js';

import type { AiActivityItem, AiActivityState } from './ai-activity';
import { AiTransactionError } from './ai-transaction-messages';

/** `1500000ugnot,3foo` → `1.5 GNOT, 3 foo` */
export const formatCoins = (coins: string): string =>
  coins
    .split(',')
    .map((coin) => {
      const [, amount, denom] = /^(\d+)(.+)$/.exec(coin) ?? [];
      if (!amount) return coin;
      return denom === GNOT_TOKEN.denom
        ? `${BigNumber(amount).shiftedBy(-GNOT_TOKEN.decimals).toFormat()} ${GNOT_TOKEN.symbol}`
        : `${BigNumber(amount).toFormat()} ${denom}`;
    })
    .join(', ');

export interface KnownToken {
  symbol: string;
  decimals: number;
}

export type TokenLookup = (path: string) => KnownToken | null;

/**
 * An amount in base units of a token the service describes. It is scaled only when
 * the wallet's own decimals agree, and the symbol is the wallet's own.
 */
export const formatTokenAmount = (
  raw: string,
  { path, decimals }: { path: string; decimals: number },
  lookup: TokenLookup,
): { text: string; known: boolean } => {
  const token = lookup(path);
  return token && token.decimals === decimals
    ? { text: `${BigNumber(raw).shiftedBy(-decimals).toFormat()} ${token.symbol}`, known: true }
    : { text: `${BigNumber(raw).toFormat()} base units`, known: false };
};

export const shortenAddress = (address: string): string => `${address.slice(0, 4)}...${address.slice(-4)}`;

/** The amount and the address when a proposal is a single send. */
export const singleSend = (
  { messages }: Pick<TransactionRequest, 'messages'>,
): { amount: string; to: string } | null => {
  const [message] = messages;
  return messages.length === 1 && message.type === '/bank.MsgSend'
    ? { amount: formatCoins(message.value.amount), to: message.value.to_address }
    : null;
};

/** Asks for a new proposal like this one; a used or old proposal is never opened again. */
export const repeatRequestText = (request: Pick<TransactionRequest, 'messages'>): string => {
  const steps = request.messages.map(({ type, value }) => {
    if (type === '/bank.MsgSend') return `Send ${formatCoins(value.amount)} to ${value.to_address}`;
    const args = (value.args ?? []).map(arg => JSON.stringify(arg)).join(', ');
    return [
      `Call ${value.func}(${args}) of ${value.pkg_path}`,
      value.send && `send ${formatCoins(value.send)} with it`,
      value.max_deposit && `max deposit ${formatCoins(value.max_deposit)}`,
    ].filter(Boolean).join(', ');
  });
  return steps.length === 1 ? steps[0] : `Prepare one transaction: ${steps.map((step, index) => `${index + 1}. ${step}`).join(' ')}`;
};

export const activityItemTitle = (item: AiActivityItem): string =>
  item.kind === 'send' ? `Send ${formatCoins(item.amount)}` : `Call ${item.func}`;

export const activityItemTarget = (item: AiActivityItem): string =>
  item.kind === 'send' ? `To ${item.to}` : item.realm;

export const ACTIVITY_STATE_TEXT: Record<AiActivityState, string> = {
  reviewing: 'Waiting for your signature',
  rejected: 'Not sent',
  submitted: 'Sent, waiting for the result',
  confirmed: 'Confirmed',
  failed: 'Failed',
  unknown: 'Result not found. It may have been sent.',
};

export const transactionErrorText = (error: unknown): string => {
  const reason = error instanceof AiTransactionError || error instanceof InvalidRequestError ? error.reason : 'failed';
  switch (reason) {
    case 'approval_pending':
      return 'Another approval is open in Adena. Finish it first, then try again.';
    case 'wallet_locked':
      return 'Unlock your wallet and try again.';
    case 'expired':
      return 'This proposal has expired. Ask the AI for a new one.';
    case 'chain_mismatch':
      return 'This proposal is for another network.';
    case 'account_mismatch':
    case 'unsupported_account':
      return 'This proposal is not for the selected account.';
    case 'disabled':
      return 'AI mode is turned off.';
    case 'malformed':
    case 'unsupported_message':
      return 'Adena does not support this proposal.';
    case 'cancelled':
      return 'Nothing was sent.';
    case 'refused':
      return 'Nothing was sent. The proposal expired, or the account, network, lock state or AI setting changed.';
    case 'device_rejected':
      return 'Nothing was sent. You rejected it on your Ledger.';
    case 'device_mismatch':
      return 'Nothing was sent. The connected Ledger does not hold this account.';
    case 'device_unreadable':
      return 'Nothing was sent. Your Ledger could not read this transaction, so it cannot sign it.';
    case 'device_failed':
      return 'Nothing was sent. Your Ledger could not sign. Make sure its Gno or Cosmos app is up to date, then try again.';
    case 'failed':
      return 'Nothing was sent. The transaction could not be signed. Please try again.';
  }
};
