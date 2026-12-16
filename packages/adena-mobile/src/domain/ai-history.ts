import { AiCardEvent, AiSwapProposal, AiToolStatus } from './ai';

// A read-only reply reconstructed from the server's committed messages.
export interface AiHistoryTurn {
  id: string;
  prompt: string;
  text: string;
  tools?: { id: string; label: string; status: AiToolStatus; drawn?: boolean }[];
  // One card per looked-up target, in the order the lookups ran.
  cards?: AiCardEvent[];
  swap?: AiSwapProposal;
}

export interface AiHistorySummary {
  id: string;
  startedAt: string;
  // The first thing asked.
  title: string;
  turnCount: number;
  // The server could not give this conversation's messages; it can still be opened to try again.
  failed?: boolean;
}

export interface AiHistoryPage {
  conversations: AiHistorySummary[];
  nextOffset?: number;
}
