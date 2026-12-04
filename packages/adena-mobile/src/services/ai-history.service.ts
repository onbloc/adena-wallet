import { AiHistoryConversation, AiHistoryDraft, AiHistorySummary, AiHistoryTurn } from '../domain/ai-history';
import { AiChatScope } from '../repositories/ai-chat.repository';
import { AiHistoryRepository } from '../repositories/ai-history.repository';
import { createId } from '../utils/id';

// Past conversations are kept to the most recent ones, each to its most recent replies.
export const MAX_HISTORY_CONVERSATIONS = 30;
export const MAX_HISTORY_TURNS = 100;
const TITLE_LENGTH = 80;

// What the assistant chat showed, kept per account and network so an earlier conversation can be read again.
// The chat itself starts empty every time it is opened; this is where the earlier ones are.
export class AiHistoryService {
  constructor(private readonly repository: AiHistoryRepository) {}

  // A conversation is stored with its first reply, so an unused one leaves nothing behind.
  startConversation(): string {
    return createId();
  }

  saveTurn(scope: AiChatScope, conversationId: string, turn: AiHistoryTurn): void {
    const conversations = this.repository.load(scope);
    const existing = conversations.find(conversation => conversation.id === conversationId);
    const turns = [...(existing?.turns ?? []).filter(item => item.id !== turn.id), turn].slice(-MAX_HISTORY_TURNS);
    const updated: AiHistoryConversation = { id: conversationId, startedAt: existing?.startedAt ?? turn.at, turns };
    const others = conversations.filter(conversation => conversation.id !== conversationId);

    // A conversation keeps its place; a new one goes first.
    const next = existing ? conversations.map(conversation => conversation.id === conversationId ? updated : conversation) : [updated, ...others];

    this.repository.save(scope, next.slice(0, MAX_HISTORY_CONVERSATIONS));
  }

  // A draft the user settled after its reply was saved.
  settleDraft(scope: AiChatScope, conversationId: string, draftId: string, state: AiHistoryDraft['state'], message?: string): void {
    const conversations = this.repository.load(scope);
    let changed = false;
    const next = conversations.map(conversation => conversation.id !== conversationId
      ? conversation
      : {
          ...conversation,
          turns: conversation.turns.map(turn => turn.drafts?.some(draft => draft.id === draftId)
            ? {
                ...turn,
                drafts: turn.drafts.map((draft) => {
                  changed = true;

                  return draft.id === draftId ? { ...draft, state, message } : draft;
                }),
              }
            : turn),
        });

    if (changed) {
      this.repository.save(scope, next);
    }
  }

  list(scope: AiChatScope): AiHistorySummary[] {
    return this.repository.load(scope)
      .filter(conversation => conversation.turns.length > 0)
      .map(conversation => ({
        id: conversation.id,
        startedAt: conversation.startedAt,
        title: conversation.turns[0].prompt.trim().slice(0, TITLE_LENGTH),
        turnCount: conversation.turns.length,
      }));
  }

  get(scope: AiChatScope, conversationId: string): AiHistoryConversation | undefined {
    return this.repository.load(scope).find(conversation => conversation.id === conversationId);
  }

  clear(scope: AiChatScope): void {
    this.repository.clear(scope);
  }

  removeAccount(accountId: string): void {
    this.repository.removeAccount(accountId);
  }
}
