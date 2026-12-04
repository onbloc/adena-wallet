import { ChatDraftView, ChatMessageView, ChatSwapView } from '../components/view-models';
import { AiDraft, AiSwapRequest } from '../domain/ai';
import { AiHistoryConversation } from '../domain/ai-history';
import type { ChatCardSets } from '../hooks/use-chat-cards';
import { formatTokenAmount } from '../utils/amount';

export const draftView = (draft: AiDraft): ChatDraftView => {
  if (draft.kind === 'realm-call') {
    return {
      id: draft.id,
      title: `Call ${draft.func}`,
      rows: [
        { label: 'From', value: draft.account.name },
        { label: 'Realm', value: draft.pkgPath, multiline: true },
        ...draft.args.map(arg => ({ label: arg.name, value: arg.value, multiline: true })),
        { label: 'Network', value: draft.network.networkName },
      ],
      state: 'pending',
    };
  }

  if (draft.kind === 'approval') {
    return {
      id: draft.id,
      title: `Approve ${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`,
      symbol: draft.token.symbol,
      tokenLocalIcon: draft.token.localIcon,
      tokenImageUrl: draft.token.imageUrl,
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
    title: `Send ${formatTokenAmount(draft.amount, draft.token.decimals)} ${draft.token.symbol}`,
    symbol: draft.token.symbol,
    tokenLocalIcon: draft.token.localIcon,
    tokenImageUrl: draft.token.imageUrl,
    rows: [
      { label: 'From', value: draft.account.name },
      { label: 'To', value: draft.toAddress, multiline: true },
      ...(draft.recipientName ? [{ label: 'Recipient', value: draft.recipientName }] : []),
      { label: 'Network', value: draft.network.networkName },
    ],
    state: 'pending',
  };
};

// 'Swap 1 GNOT → GNS'; the ids and amount prefill the swap screen.
export const swapView = ({ from, to, amount, inputTokenId, outputTokenId }: AiSwapRequest): ChatSwapView => ({
  title: `Swap ${amount === undefined ? '' : `${amount} `}${from} → ${to}`,
  inputTokenId,
  outputTokenId,
  amount,
});

export const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_balance: 'Balance',
  get_native_balance: 'GNOT balance',
  get_token_balances: 'Token balances',
  get_nfts_balance: 'NFTs',
  list_account_transactions: 'Transactions',
  list_native_transfers: 'GNOT transfers',
  list_token_transfers: 'Token transfers',
  get_token_info: 'Token info',
  get_transaction: 'Transaction',
  get_realm_info: 'Realm info',
  get_realm_source: 'Realm source',
  transfer: 'Transfer',
  approve: 'Approval',
  call_realm: 'Realm call',
};

export const toolLabel = (name: string): string => TOOL_LABELS[name] ?? name.replace(/_/g, ' ');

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
        swap: turn.swap && swapView(turn.swap),
      },
    ];
  });

  return { messages, sets };
};
