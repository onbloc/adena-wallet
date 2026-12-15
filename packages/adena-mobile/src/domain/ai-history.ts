import { Activity } from './activity';
import { AiBalanceAsset, AiNftRef, AiSwapProposal, AiToolStatus } from './ai';
import { LocalTokenIcon } from './token';

// What the chat showed of a transaction the assistant prepared, as it stood when the reply was saved.
export interface AiHistoryDraft {
  id: string;
  title: string;
  symbol?: string;
  tokenLocalIcon?: LocalTokenIcon;
  tokenImageUrl?: string;
  rows: { label: string; value: string; multiline?: boolean }[];
  // 'pending' is a draft nobody settled: it can no longer be reviewed, so it reads as dismissed.
  state: 'pending' | 'sent' | 'submitted' | 'unconfirmed' | 'dismissed';
  message?: string;
}

// What the chat showed for one reply, kept so a past conversation can be drawn again as it looked. Only the data a card is
// drawn from is kept; names, images and prices are read again when it is drawn.
export interface AiHistoryTurn {
  id: string;
  // ISO-8601.
  at: string;
  prompt: string;
  // The reply as the chat showed it.
  text: string;
  tools?: { id: string; label: string; status: AiToolStatus }[];
  warnings?: string[];
  error?: string;
  nfts?: { address: string; items: AiNftRef[] };
  activities?: { address?: string; activities: Activity[] };
  transaction?: Activity;
  balances?: { account: string; assets: AiBalanceAsset[] };
  drafts?: AiHistoryDraft[];
  swap?: AiSwapProposal;
}

export interface AiHistoryConversation {
  id: string;
  // ISO-8601, of its first reply.
  startedAt: string;
  turns: AiHistoryTurn[];
}

export interface AiHistorySummary {
  id: string;
  startedAt: string;
  // The first thing asked.
  title: string;
  turnCount: number;
}
