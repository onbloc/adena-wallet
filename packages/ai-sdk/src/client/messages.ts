import { AnswerCard, AnswerCardKind, readAnswerCard } from '../cards/registry';
import { asRecord } from '../guards';
import { ProposalReading, readProposal } from '../proposal/read-proposal';

export type ChatMessage
  = | { kind: 'user' | 'assistant'; id: string; text: string }
    | { kind: 'proposal'; id: string; proposal: ProposalReading }
    | { kind: 'card'; id: string; card: AnswerCard };

interface ProposalOwner {
  chainId: string;
  owner: string;
}

/** Only public text: tool results and reasoning blocks are left out. */
export const contentText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      const record = asRecord(block);
      return record?.type === 'text' && typeof record.text === 'string' ? record.text : '';
    })
    .join('');
};

const toChatMessage = (
  raw: unknown,
  index: number,
  identity: ProposalOwner,
  cards: readonly AnswerCardKind[],
): ChatMessage | null => {
  const message = asRecord(raw);
  if (!message) return null;
  const id = typeof message.id === 'string' && message.id ? message.id : `message-${index}`;

  if (message.type === 'human' || message.type === 'ai') {
    const text = contentText(message.content);
    return text ? { kind: message.type === 'human' ? 'user' : 'assistant', id, text } : null;
  }
  const proposal = readProposal(message, identity);
  if (proposal) return { kind: 'proposal', id, proposal };
  // A thread can hold cards made for another host.
  const card = readAnswerCard(message, identity);
  return card && cards.includes(card.kind) ? { kind: 'card', id, card } : null;
};

/** Reads `values.messages` of a thread state or a `values` event; null when there is none. */
export const readMessages = (
  values: unknown,
  identity: ProposalOwner,
  cards: readonly AnswerCardKind[],
): ChatMessage[] | null => {
  const messages = asRecord(values)?.messages;
  if (!Array.isArray(messages)) return null;
  return messages
    .map((message, index) => toChatMessage(message, index, identity, cards))
    .filter((message): message is ChatMessage => message !== null);
};

/**
 * Builds the visible conversation during a run. Text deltas are shown until the
 * next full state, which always wins; proposals and cards only ever come from full states.
 */
export class MessageAccumulator {
  private settled: ChatMessage[] = [];
  private readonly streaming = new Map<string, string>();
  // Text a full state left out, kept in case that message goes on streaming.
  private readonly omitted = new Map<string, string>();
  private hasState = false;
  private hasGap = false;
  private readonly identity: ProposalOwner;
  private readonly cards: readonly AnswerCardKind[];

  constructor(identity: ProposalOwner, cards: readonly AnswerCardKind[]) {
    this.identity = identity;
    this.cards = cards;
  }

  /**
   * The server restarted the run, so what the last attempt sent is not final.
   * Returns whether text on screen was dropped.
   */
  public restart(): boolean {
    const dropped = this.streaming.size > 0;
    this.streaming.clear();
    this.omitted.clear();
    this.hasState = false;
    return dropped;
  }

  /** Events were lost: further deltas would join the wrong text, so wait for a full state. */
  public markGap(): void {
    this.hasGap = true;
  }

  /** Whether the snapshot is exactly the last full state. */
  public get isSettled(): boolean {
    return this.hasState && !this.hasGap && this.streaming.size === 0;
  }

  public applyValues(values: unknown): boolean {
    const messages = readMessages(values, this.identity, this.cards);
    if (!messages) return false;
    this.settled = messages;
    this.streaming.forEach((text, id) => this.omitted.set(id, text));
    this.streaming.clear();
    this.hasState = true;
    this.hasGap = false;
    return true;
  }

  public applyDelta(payload: unknown): boolean {
    if (this.hasGap) return false;
    const chunk = asRecord(Array.isArray(payload) ? payload[0] : null);
    if (!chunk || typeof chunk.id !== 'string' || !chunk.id) return false;
    const isDelta = chunk.type === 'AIMessageChunk';
    if (!isDelta && chunk.type !== 'ai') return false;
    const text = contentText(chunk.content);
    if (!text) return false;
    // A full state already holds this message.
    if (this.settled.some(message => message.id === chunk.id)) return false;
    const previous = this.streaming.get(chunk.id) ?? this.omitted.get(chunk.id) ?? '';
    this.streaming.set(chunk.id, isDelta ? previous + text : text);
    return true;
  }

  public snapshot(): ChatMessage[] {
    return [
      ...this.settled,
      ...[...this.streaming].map(([id, text]): ChatMessage => ({ kind: 'assistant', id, text })),
    ];
  }
}
