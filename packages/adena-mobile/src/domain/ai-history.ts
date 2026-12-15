import { Activity } from './activity';
import { AiBalanceAsset, AiNftRef, AiSwapProposal, AiToolStatus } from './ai';

// A read-only reply reconstructed from the server's committed messages.
export interface AiHistoryTurn {
  id: string;
  prompt: string;
  text: string;
  tools?: { id: string; label: string; status: AiToolStatus }[];
  nfts?: { address: string; items: AiNftRef[] };
  activities?: { address?: string; activities: Activity[] };
  transaction?: Activity;
  swap?: AiSwapProposal;
  balances?: { account: string; assets: AiBalanceAsset[] };
}

export interface AiHistorySummary {
  id: string;
  startedAt: string;
  // The first thing asked.
  title: string;
  turnCount: number;
}

export interface AiHistoryPage {
  conversations: AiHistorySummary[];
  nextOffset?: number;
}
