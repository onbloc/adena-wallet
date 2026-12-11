import { Activity } from './activity';
import { AiBalanceAsset, AiNftRef, AiToolStatus } from './ai';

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
