import { ActivityDetailRowView, ChatDraftView, ChatMessageView, ChatTransactionView } from '../components/view-models';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../domain/activity';
import { AiDraft } from '../domain/ai';
import { AiHistoryConversation } from '../domain/ai-history';
import { Network } from '../domain/network';
import { Token } from '../domain/token';
import type { ChatCardSets } from '../hooks/use-chat-cards';
import { formatAddress, formatHash } from '../utils/address';
import { formatTokenAmount } from '../utils/amount';
import { explorerName, transactionExplorerUrl } from '../utils/explorer';
import { activityIcon, formatActivityAmount, formatLongDateTime, formatShortDateTime } from './activity.presenter';

export const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_balance: 'Balance',
  list_transactions: 'Transactions',
  list_transfers: 'Transfers',
  get_transaction: 'Transaction',
  get_chain_status: 'Chain status',
  get_gnot_supply: 'GNOT supply',
  list_prices: 'Prices',
  search_tokens: 'Token search',
  get_token_info: 'Token info',
  list_token_transfers: 'Token transfers',
  get_nfts: 'NFTs',
  prepare_transfer: 'Transfer',
  prepare_approve: 'Approval',
};

export const toolLabel = (name: string): string => TOOL_LABELS[name] ?? name.replace(/_/g, ' ');

// A prepared transaction as the chat's card shows it; the fiat estimate is added where the prices are known.
export const draftView = (draft: AiDraft): ChatDraftView => {
  const amount = `${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`;
  const token = { symbol: draft.token.symbol, tokenLocalIcon: draft.token.localIcon, tokenImageUrl: draft.token.imageUrl };

  if (draft.kind === 'approval') {
    return {
      id: draft.id,
      title: `Approve ${amount}`,
      ...token,
      rows: [
        { label: 'From', value: draft.account.name },
        { label: 'Spender', value: draft.spenderAddress, multiline: true },
        ...(draft.spenderName ? [{ label: 'Name', value: draft.spenderName }] : []),
        { label: 'Network', value: draft.network.networkName },
      ],
      state: 'pending',
    };
  }

  return {
    id: draft.id,
    title: `Send ${amount}`,
    ...token,
    rows: [
      { label: 'From', value: draft.account.name },
      { label: 'To', value: draft.toAddress, multiline: true },
      ...(draft.recipientName ? [{ label: 'Recipient', value: draft.recipientName }] : []),
      { label: 'Network', value: draft.network.networkName },
    ],
    state: 'pending',
  };
};

// A transaction the assistant looked up, drawn like the Activity detail. A call does not say which function it
// called, so only a transfer carries a title.
export const toChatTransaction = (activity: Activity, tokens: Token[], network: Network): ChatTransactionView => {
  const explorerUrl = transactionExplorerUrl(network, activity.hash) ?? undefined;
  const explorer = explorerName(network);
  const hasAmount = activity.amount && activity.amount.value !== '' && activity.amount.value !== '0';
  const party = (label: string, address: string): ActivityDetailRowView => ({
    label,
    value: formatAddress(address),
    copy: { value: address, label: `Copy ${label.toLowerCase()} address` },
  });
  const incoming = activity.direction === ActivityDirection.IN;
  const counterparty = incoming ? activity.from && party('From', activity.from) : activity.to && party('To', activity.to);
  const otherSide = incoming ? activity.to && party('To', activity.to) : activity.from && party('From', activity.from);

  return {
    title: activity.type === ActivityType.TRANSFER ? activity.title : undefined,
    amountLabel: hasAmount && activity.amount ? formatActivityAmount(activity.amount, tokens, activity.type === ActivityType.TRANSFER_GRC721) : undefined,
    status: activity.status === ActivityStatus.FAIL ? 'Failed' : 'Confirmed',
    icon: activityIcon(activity),
    dateLabel: formatLongDateTime(activity.timestamp),
    rows: [
      ...(counterparty ? [counterparty] : []),
      ...(activity.networkFee ? [{ label: 'Network fee', value: formatActivityAmount(activity.networkFee, tokens) }] : []),
      explorerUrl
        ? { label: 'Transaction', value: formatHash(activity.hash), open: { url: explorerUrl, label: `View on ${explorer}` } }
        : { label: 'Transaction', value: formatHash(activity.hash), copy: { value: activity.hash, label: 'Copy transaction hash', message: 'Transaction hash copied' } },
    ],
    moreRows: [
      { label: 'Type', value: activity.typeName ?? activity.title },
      ...(otherSide ? [otherSide] : []),
      { label: 'Network', value: network.networkName },
      ...(activity.height ? [{ label: 'Block', value: String(activity.height) }] : []),
      { label: 'Submitted on', value: formatShortDateTime(activity.timestamp) ?? '-' },
    ],
    hash: activity.hash,
    explorerUrl,
    explorerName: explorer,
  };
};

// An earlier conversation as the chat would hold it: its messages, and what each reply's lookups returned for the cards.
export const toChatTranscript = (conversation: AiHistoryConversation): { messages: ChatMessageView[]; sets: ChatCardSets } => {
  const sets: ChatCardSets = { nfts: {}, balances: {}, activities: {}, transactions: {} };
  const messages = conversation.turns.flatMap((turn): ChatMessageView[] => {
    if (turn.nfts) {
      sets.nfts[turn.id] = turn.nfts;
    }

    if (turn.balances) {
      sets.balances[turn.id] = turn.balances;
    }

    if (turn.activities) {
      sets.activities[turn.id] = turn.activities;
    }

    if (turn.transaction) {
      sets.transactions[turn.id] = turn.transaction;
    }

    return [
      { id: `${turn.id}-user`, role: 'user', text: turn.prompt },
      {
        id: turn.id,
        role: 'assistant',
        text: turn.text,
        tools: turn.tools,
        warnings: turn.warnings,
        error: turn.error,
        // A draft nobody settled can no longer be reviewed, so it reads as dismissed.
        drafts: turn.drafts?.map(draft => draft.state === 'pending' ? { ...draft, state: 'dismissed' } : draft),
      },
    ];
  });

  return { messages, sets };
};
