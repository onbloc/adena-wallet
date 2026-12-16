import { AiCardEvent, AiSwapProposal } from '../domain/ai';
import { AiHistorySummary, AiHistoryTurn } from '../domain/ai-history';
import { AgentThread, agentUserText, replayAgentMessages } from '../infrastructure/ai/agent-server.client';
import { toolLabel } from '../presenters/chat.presenter';
import { cardKey, isToolFailure, mergeCard, parseToolResult, shouldDrawLookup, toToolResultEvent } from './ai-tool-results';

export const summarizeThread = (thread: AgentThread, messages: unknown[]): AiHistorySummary | undefined => {
  let title = '';
  let turnCount = 0;

  for (const message of messages) {
    const prompt = agentUserText(message);

    if (prompt) {
      if (turnCount === 0) {
        title = prompt.slice(0, 80);
      }

      turnCount += 1;
    }
  }

  return turnCount === 0 ? undefined : { id: thread.id, startedAt: thread.createdAt, title, turnCount };
};

export const restoreHistoryTurns = (messages: unknown[], account: string, reviewedSwap: (id: string) => AiSwapProposal | undefined): AiHistoryTurn[] => {
  const turns: AiHistoryTurn[] = [];
  let turn: AiHistoryTurn | undefined;
  const tools = new Map<string, NonNullable<AiHistoryTurn['tools']>[number]>();
  const cards = new Map<string, AiCardEvent>();
  const finishTurn = (): void => {
    if (turn) {
      if (tools.size) {
        turn.tools = [...tools.values()];
      }

      if (cards.size) {
        turn.cards = [...cards.values()];
      }

      turns.push(turn);
    }

    tools.clear();
    cards.clear();
  };

  for (const event of replayAgentMessages(messages)) {
    if (event.type === 'question') {
      finishTurn();
      turn = event.prompt ? { id: String(turns.length), prompt: event.prompt, text: '' } : undefined;
    }
    else if (turn && event.type === 'text') {
      turn.text += event.delta;
    }
    else if (turn && event.type === 'tool-result') {
      const failed = event.failed || isToolFailure(event.content);

      let drawn = false;

      if (!failed && event.name === 'prepare_swap') {
        // Resume only a swap reviewed on this device; never rebuild it from a server artifact.
        const summary = parseToolResult(event.content);

        if (summary?.status === 'prepared' && summary.kind === 'swap' && typeof summary.proposal_id === 'string' && /^[a-f0-9]{32}$/.test(summary.proposal_id)) {
          turn.swap ??= reviewedSwap(summary.proposal_id);
          drawn = turn.swap !== undefined;
        }
      }

      // Other historical cards only show public lookup data.
      const card = !failed && shouldDrawLookup(event.lookup, turn.prompt, account)
        ? toToolResultEvent(event.name, event.content, event.lookup?.address ?? account)
        : null;

      if (card) {
        const key = cardKey(turn.id, card);

        cards.set(key, mergeCard(cards.get(key), card));
        drawn = true;
      }

      tools.set(event.id, { id: event.id, label: toolLabel(event.name), status: failed ? 'error' : 'done', drawn });
    }
  }

  finishTurn();
  return turns;
};
