import { ActivityDetailRowView, ChatDraftView, ChatMessageView, ChatSwapView, ChatTransactionView } from '../components/view-models';
import { Activity, ActivityDirection, ActivityStatus, ActivityType } from '../domain/activity';
import { AiActionRow, AiCardEvent, AiDraft, AiSwapProgress, AiSwapProposal } from '../domain/ai';
import { AiHistoryTurn } from '../domain/ai-history';
import { Network } from '../domain/network';
import { Token } from '../domain/token';
import type { ChatCardSets } from '../hooks/use-chat-cards';
import type { ActionIntent, TokenInfo, Tokens } from '../services/ai-action-proposal';
import { amountText, duration, LIMIT, WUGNOT_KEY } from '../services/ai-action-proposal';
import { cardKey } from '../services/ai-tool-results';
import { formatAddress, formatHash } from '../utils/address';
import { formatTokenAmount } from '../utils/amount';
import { BigNumber } from '../utils/big-number';
import { explorerName, transactionExplorerUrl } from '../utils/explorer';
import { stripMarkdownTables } from '../utils/markdown';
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
  list_active_tokens: 'Active tokens',
  list_recent_tokens: 'Recent tokens',
  list_top_holder_tokens: 'Tokens by holders',
  list_active_nft_collections: 'Active NFT collections',
  list_top_nft_collections: 'Top NFT collections',
  list_recent_nft_collections: 'Recent NFT collections',
  list_recent_nft_mints: 'Recent NFT mints',
  get_swap_quote: 'Swap quote',
  prepare_transfer: 'Transfer',
  prepare_approve: 'Approval',
  prepare_swap: 'Swap',
  list_account_orders: 'Orders',
  get_order: 'Order',
  get_order_reference_price: 'Reference price',
  list_limit_order_fills: 'Order fills',
  list_account_positions: 'Liquidity positions',
  get_position: 'Position',
  get_account_position_reward_summary: 'Liquidity rewards',
  list_pools: 'Pools',
  prepare_limit_order: 'Limit order',
  prepare_dca_order: 'DCA order',
  prepare_cancel_order: 'Cancel order',
  prepare_claim_dca: 'Claim DCA',
  prepare_add_liquidity: 'Add liquidity',
  prepare_increase_liquidity: 'Increase liquidity',
  prepare_remove_liquidity: 'Remove liquidity',
  prepare_stake_lp: 'Stake position',
  prepare_unstake_lp: 'Unstake position',
  prepare_collect_lp_fees: 'Collect fees',
  prepare_claim_staking_rewards: 'Claim rewards',
};

export const toolLabel = (name: string): string => TOOL_LABELS[name] ?? name.replace(/_/g, ' ');

const percent = (basisPoints: bigint, base: number): string => `${Number(basisPoints) / base}%`;

const utc = (seconds: bigint): string => `${new Date(Number(seconds) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// How much of `quote` one `base` is worth in this order.
const price = (quoteAmount: bigint, quote: TokenInfo, baseAmount: bigint, base: TokenInfo): string =>
  new BigNumber(quoteAmount.toString()).shiftedBy(-quote.decimals).dividedBy(new BigNumber(baseAmount.toString()).shiftedBy(-base.decimals)).precision(6).toFixed();

// A token and its amount with the key that identifies it; `native` when the transaction wraps the coin it pays with.
const tokenRow = (label: string, tokens: Tokens, key: string, amount: bigint, native?: TokenInfo): AiActionRow => ({
  label,
  value: native ? `${amountText(native, amount)}, wrapped into ${tokens[key].symbol}\n${key}` : `${amountText(tokens[key], amount)}\n${key}`,
  multiline: true,
});

const rawAmounts = (label: string, first: bigint, second: bigint): AiActionRow[] => [
  { label: `${label} token 0 (base units)`, value: first.toString() },
  { label: `${label} token 1 (base units)`, value: second.toString() },
];

const positionRow = (positionId: bigint): AiActionRow => ({ label: 'Position', value: `#${positionId}` });

const UNKNOWN_TOKENS = 'The proposal does not name the position\'s tokens, so the amounts are shown in their smallest units.';

interface ActionReview { title: string; rows: AiActionRow[]; notices: string[] }

// What the user agrees to, from the values the wallet checked. `wrapped` is the native coin when the transaction wraps it.
export const describeAction = (intent: ActionIntent, tokens: Tokens, wrapped?: TokenInfo): ActionReview => {
  const wrapNotice = wrapped ? ['Your GNOT is wrapped into WGNOT by this transaction.'] : [];
  const unusedNotice = wrapped ? [...wrapNotice, 'Wrapped GNOT the pool does not use stays in your account as WGNOT.'] : [];

  switch (intent.action) {
    case 'limit_order': {
      const [input, output] = [tokens[intent.tokenIn], tokens[intent.tokenOut]];
      const sell = intent.baseToken === intent.tokenIn;
      const [base, quote] = sell ? [input, output] : [output, input];
      const [quoteAmount, baseAmount] = sell ? [intent.taking, intent.making] : [intent.making, intent.taking];

      return {
        title: 'Create limit order',
        rows: [
          { label: 'Order', value: `${sell ? 'Sell' : 'Buy'} ${base.symbol}` },
          tokenRow('You pay', tokens, intent.tokenIn, intent.making, wrapped),
          tokenRow('Target receive', tokens, intent.tokenOut, intent.taking),
          { label: 'Limit price', value: `1 ${base.symbol} = ${price(quoteAmount, quote, baseAmount, base)} ${quote.symbol}` },
          { label: 'Slippage', value: percent(intent.slippageBps, 100) },
          { label: 'Order expires', value: utc(intent.expiry) },
        ],
        notices: ['What you pay is held in escrow until the order fills, expires or you cancel it.', 'The order may fill in part, or not at all.', ...wrapNotice],
      };
    }

    case 'dca_order': {
      const total = intent.amount * intent.count;

      return {
        title: 'Create DCA order',
        rows: [
          tokenRow('Sell each round', tokens, intent.tokenIn, intent.amount, wrapped),
          { label: 'Buy', value: `${tokens[intent.tokenOut].symbol}\n${intent.tokenOut}`, multiline: true },
          { label: 'Rounds', value: intent.count.toString() },
          { label: 'Every', value: duration(intent.interval) },
          { label: 'Slot offset (UTC)', value: duration(intent.slotOffset) },
          { label: 'Total escrowed', value: amountText(tokens[intent.tokenIn], total) },
        ],
        notices: ['The total for every round is held in escrow when the order is created.', 'Later rounds trade at the market price of their time; it is not guaranteed.', ...wrapNotice],
      };
    }

    case 'order_cancel': {
      const limit = intent.path === LIMIT.path;

      return {
        title: limit ? 'Cancel limit order' : 'Cancel DCA order',
        rows: [{ label: 'Type', value: limit ? 'Limit order' : 'DCA order' }, { label: 'Order ID', value: intent.orderId.toString() }],
        notices: ['What is still held in escrow for the order comes back to your account.'],
      };
    }

    case 'dca_claim':
      return {
        title: 'Claim DCA order',
        rows: [{ label: 'Type', value: 'DCA order' }, { label: 'Order ID', value: intent.orderId.toString() }],
        notices: ['The output claimed is what the executed rounds have produced so far; it is not known until the transaction runs.'],
      };
    case 'lp_open':
    case 'lp_increase': {
      const [token0, token1] = [tokens[intent.token0], tokens[intent.token1]];

      return {
        title: intent.action === 'lp_open' ? 'Add liquidity' : 'Increase liquidity',
        rows: [
          ...(intent.action === 'lp_increase' ? [positionRow(intent.positionId)] : []),
          { label: 'Pool', value: `${token0.symbol} / ${token1.symbol}, ${percent(intent.fee, 10_000)} fee` },
          tokenRow('Up to', tokens, intent.token0, intent.amount0, intent.token0 === WUGNOT_KEY ? wrapped : undefined),
          tokenRow('And up to', tokens, intent.token1, intent.amount1, intent.token1 === WUGNOT_KEY ? wrapped : undefined),
          { label: `Minimum ${token0.symbol}`, value: amountText(token0, intent.min0) },
          { label: `Minimum ${token1.symbol}`, value: amountText(token1, intent.min1) },
          ...(intent.action === 'lp_open' ? [{ label: 'Ticks', value: `${intent.tickLower} to ${intent.tickUpper}` }] : []),
        ],
        notices: ['The pool takes only what the range needs, up to the amounts above; the rest stays in your account.', 'Token approvals can remain after the transaction.', ...unusedNotice],
      };
    }

    case 'lp_remove':
      return {
        title: 'Remove liquidity',
        rows: [positionRow(intent.positionId), { label: 'Liquidity to remove', value: intent.liquidity.toString() }, ...rawAmounts('Minimum', intent.min0, intent.min1)],
        notices: [UNKNOWN_TOKENS],
      };
    case 'lp_stake':
      return {
        title: 'Stake position',
        rows: [positionRow(intent.positionId)],
        notices: ['The position\'s NFT moves to the staker and cannot be transferred until you unstake it.'],
      };
    case 'lp_unstake':
      return {
        title: 'Unstake position',
        rows: [positionRow(intent.positionId)],
        notices: ['The position\'s NFT returns to your account. Rewards are not paid by this transaction.'],
      };
    case 'lp_collect_fees':
      return { title: 'Collect fees', rows: [positionRow(intent.positionId)], notices: ['What you receive depends on the fees the position has earned.'] };
    case 'lp_claim_rewards':
      return {
        title: 'Claim staking rewards',
        rows: [positionRow(intent.positionId)],
        notices: ['Rewards can be reduced by warm-up penalties and a staking reward fee.'],
      };
  }
};

// The card stays short; the review shows every row.
const ACTION_CARD_MAX_ROWS = 8;

const cardRows = (rows: AiActionRow[]): ChatDraftView['rows'] => rows.length <= ACTION_CARD_MAX_ROWS
  ? rows
  : [...rows.slice(0, ACTION_CARD_MAX_ROWS - 1), { label: 'More', value: `${rows.length - ACTION_CARD_MAX_ROWS + 1} more in the review` }];

// A prepared transaction as the chat's card shows it; the fiat estimate is added where the prices are known.
export const draftView = (draft: AiDraft): ChatDraftView => {
  if (draft.kind === 'action') {
    return { id: draft.id, title: draft.title, rows: cardRows(draft.rows), state: 'pending' };
  }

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

const STEP_LABELS = { pending: 'Awaiting confirmation', committed: 'Confirmed', failed: 'Failed' };

export const chatSwapView = (proposal: AiSwapProposal, progress?: AiSwapProgress, canStart = true, now = Date.now()): ChatSwapView => {
  const { input, output, amountIn, estimatedOut, minimumOut, exactOut } = proposal;
  const expired = now >= proposal.expiresAt;
  const swap = progress?.swap?.status;
  const withdrawal = progress?.withdrawal?.status;
  const unwrap = progress?.unwrap ?? false;
  const waitingForAmount = unwrap && swap === 'committed' && !progress?.received;

  return {
    title: exactOut
      ? `Swap ${input.symbol} for ${formatTokenAmount(estimatedOut, output.decimals)} ${unwrap ? 'GNOT' : output.symbol}`
      : `Swap ${formatTokenAmount(amountIn, input.decimals)} ${input.symbol} → ${unwrap ? 'GNOT' : output.symbol}`,
    quote: {
      status: 'ready',
      rows: [
        ...(exactOut
          ? [
              { label: 'Estimated spend', value: `${formatTokenAmount(amountIn, input.decimals)} ${input.symbol}` },
              { label: 'Maximum spend', value: `${formatTokenAmount(exactOut.maximumIn, input.decimals)} ${input.symbol}` },
            ]
          : [{ label: 'Estimated output', value: `${formatTokenAmount(estimatedOut, output.decimals)} ${output.symbol}` }]),
        { label: 'Minimum output', value: `${formatTokenAmount(minimumOut, output.decimals)} ${output.symbol}` },
        ...(progress?.received ? [{ label: 'Received', value: `${formatTokenAmount(progress.received, output.decimals)} ${output.symbol}` }] : []),
      ],
    },
    flow: {
      proposal,
      steps: [
        { label: unwrap ? 'Swap to WGNOT' : 'Swap', status: swap ? STEP_LABELS[swap] : expired || !canStart ? 'Not submitted' : 'Ready for review' },
        ...(unwrap ? [{ label: 'Unwrap to GNOT', status: withdrawal ? STEP_LABELS[withdrawal] : progress?.received ? 'Ready for review' : swap === 'failed' ? 'Not started' : 'Waiting for swap' }] : []),
      ],
      action: !swap && !expired && canStart
        ? 'swap'
        : unwrap && progress?.received && (!withdrawal || withdrawal === 'failed') ? 'unwrap' : undefined,
      notice: waitingForAmount
        ? 'Swap confirmed. Waiting for the exact WGNOT received.'
        : !swap && expired ? 'This proposal expired. Ask Chat for a fresh swap.' : undefined,
    },
  };
};

// What each lookup of a reply returned, as the sets the cards are drawn from; keys are `cardKey`s.
export const toCardSets = (cards: Record<string, AiCardEvent>): ChatCardSets => {
  const sets: ChatCardSets = { nfts: {}, balances: {}, activities: {}, transactions: {}, lookups: {}, rankings: {} };

  for (const [key, card] of Object.entries(cards)) {
    if (card.type === 'nfts') {
      sets.nfts[key] = { address: card.address, items: card.items };
    }
    else if (card.type === 'balances') {
      sets.balances[key] = { account: card.account, assets: card.assets };
    }
    else if (card.type === 'activities') {
      sets.activities[key] = { address: card.address, activities: card.activities };
    }
    else if (card.type === 'transaction') {
      sets.transactions[key] = card.activity;
    }
    else if (card.type === 'ranking') {
      sets.rankings[key] = card.ranking;
    }
    else {
      sets.lookups[key] = card;
    }
  }

  return sets;
};

// Each looked-up target is a card of its own, right after the reply that asked for it; its id is its card key. A reply
// that has a ranking card loses the markdown table of the same rows but keeps its other words.
export const withCardMessages = (messages: ChatMessageView[], order: Record<string, string[]>): ChatMessageView[] =>
  messages.flatMap((message) => {
    const keys = order[message.id] ?? [];
    const reply = keys.some(key => key.startsWith(`${message.id}:ranking:`)) ? { ...message, text: stripMarkdownTables(message.text) } : message;

    return [reply, ...keys.map((id): ChatMessageView => ({ id, role: 'assistant', text: '' }))];
  });

// An earlier conversation as the chat would hold it: its messages, and what each reply's lookups returned for the cards.
export const toChatTranscript = (turns: AiHistoryTurn[]): { messages: ChatMessageView[]; sets: ChatCardSets } => {
  const cards: Record<string, AiCardEvent> = {};
  const order: Record<string, string[]> = {};
  const messages = turns.flatMap((turn): ChatMessageView[] => {
    for (const card of turn.cards ?? []) {
      const key = cardKey(turn.id, card);

      cards[key] = card;
      (order[turn.id] ??= []).push(key);
    }

    return [
      { id: `${turn.id}-user`, role: 'user', text: turn.prompt },
      {
        id: turn.id,
        role: 'assistant',
        text: turn.text,
        tools: turn.tools,
        swap: turn.swap && chatSwapView(turn.swap, undefined, false),
      },
    ];
  });

  return { messages: withCardMessages(messages, order), sets: toCardSets(cards) };
};
