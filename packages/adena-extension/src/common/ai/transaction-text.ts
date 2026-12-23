import { InvalidRequestError } from '@adena-wallet/ai-sdk';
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

export const activityItemTitle = (item: AiActivityItem): string =>
  item.kind === 'send' ? `Send ${formatCoins(item.amount)}` : `Call ${item.func}`;

export const activityItemTarget = (item: AiActivityItem): string =>
  item.kind === 'send' ? `To ${item.to}` : item.realm;

export const ACTIVITY_STATE_TEXT: Record<AiActivityState, string> = {
  reviewing: 'Waiting for your approval',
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
    case 'failed':
      return 'The approval could not be opened. Please try again.';
  }
};
