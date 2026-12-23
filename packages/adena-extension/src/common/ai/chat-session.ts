import {
  type AdenaAi,
  AiServiceError,
  type ChatEvent,
  type ChatMessage,
  identityKey,
  type RunReference,
  type WalletIdentity,
} from '@adena-wallet/ai-sdk';

import { AiLastChatStore } from './ai-last-chat';

export type ChatStatus = 'idle' | 'loading' | 'answering' | 'reconnecting';

export interface ChatSnapshot {
  threadId: string | null;
  messages: ChatMessage[];
  status: ChatStatus;
  /** The run can be stopped once the service has confirmed it. */
  canStop: boolean;
  error: unknown;
  /** The last run ended without a complete answer. */
  incomplete: boolean;
  /** Text that was not accepted; the input offers it again. */
  unsentText: string | null;
}

const EMPTY: ChatSnapshot = {
  threadId: null,
  messages: [],
  status: 'idle',
  canStop: false,
  error: null,
  incomplete: false,
  unsentText: null,
};

const LOCAL_MESSAGE_ID = 'local-user-message';

export interface ChatSessionOptions {
  ai: Pick<AdenaAi, 'chat' | 'threads'>;
  identity: WalletIdentity;
  lastChats: AiLastChatStore;
  /** Called when the thread list or the request allowance changed. */
  onChanged?: () => void;
  locale?: string;
  timezone?: string;
}

/**
 * One account's open chat. It lives above the routes, so moving to another
 * screen or an approval keeps the answer coming; a reopened popup resumes it.
 */
export class ChatSession {
  private snapshot: ChatSnapshot = EMPTY;
  private readonly listeners = new Set<() => void>();
  private readonly key: string;
  // The operation that owns the snapshot; anything older must not write to it.
  private controller: AbortController | null = null;
  private runId: string | null = null;
  private disposed = false;
  private storing: Promise<void> = Promise.resolve();

  constructor(private readonly options: ChatSessionOptions) {
    this.key = identityKey(options.identity);
  }

  public getSnapshot = (): ChatSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Stops following; a run on the service goes on and can be resumed. */
  public dispose = (): void => {
    this.disposed = true;
    this.controller?.abort();
    this.controller = null;
    this.listeners.clear();
  };

  public startNew = (): void => {
    this.controller?.abort();
    this.controller = null;
    this.runId = null;
    this.update(EMPTY);
  };

  public clearUnsentText = (): void => this.update({ unsentText: null });

  /** Loads a chat and follows its answer. The chat already open is left as it is unless `reload` is set. */
  public open = async (threadId: string, reload = false): Promise<void> => {
    if (this.disposed || (this.snapshot.threadId === threadId && !reload)) return;
    const controller = this.begin({ ...EMPTY, threadId, status: 'loading' });
    const { ai, identity, lastChats } = this.options;
    try {
      const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      this.update({ messages });
      await this.storing;
      const last = await lastChats.get(this.key).catch(() => null);
      if (!this.owns(controller)) return;
      if (last?.threadId === threadId && last.runId) {
        this.runId = last.runId;
        this.update({ status: 'answering', canStop: true });
        await this.resume({ threadId, runId: last.runId }, controller);
        return;
      }
      this.store({ threadId });
      this.update({ status: 'idle' });
    }
    catch (error) {
      if (!this.owns(controller)) return;
      if (error instanceof AiServiceError && error.kind === 'not_found') this.forget(threadId);
      this.fail(error);
    }
  };

  private resume = async (run: RunReference, controller: AbortController): Promise<void> => {
    const { ai, identity } = this.options;
    try {
      await this.follow(ai.chat.resume(identity, run, controller.signal), controller);
    }
    catch (error) {
      if (!(error instanceof AiServiceError) || error.kind !== 'not_found' || !this.owns(controller)) throw error;
      // The run is gone but the chat is not; the messages say how it ended.
      this.runId = null;
      this.store({ threadId: run.threadId });
      await this.reload(controller);
      if (this.owns(controller)) this.update({ status: 'idle', canStop: false });
    }
  };

  /** Returns false when the message was not taken because an answer is still coming. */
  public send = (text: string): boolean => {
    const trimmed = text.trim();
    if (this.disposed || !trimmed || this.snapshot.status !== 'idle') return false;
    this.sendMessage(trimmed).catch(() => undefined);
    return true;
  };

  public stop = async (): Promise<void> => {
    const { threadId } = this.snapshot;
    const { runId, controller } = this;
    if (!threadId || !runId || !controller) return;
    this.update({ canStop: false });
    try {
      await this.options.ai.chat.cancel(this.options.identity, { threadId, runId });
    }
    catch (error) {
      if (this.owns(controller) && this.runId === runId) this.update({ canStop: true, error });
    }
  };

  private sendMessage = async (text: string): Promise<void> => {
    const { ai, identity, locale, timezone } = this.options;
    const previous = this.snapshot.messages;
    const { threadId } = this.snapshot;
    this.runId = null;
    const controller = this.begin({
      ...this.snapshot,
      messages: [...previous, { kind: 'user', id: LOCAL_MESSAGE_ID, text }],
      status: 'answering',
      canStop: false,
      error: null,
      incomplete: false,
      unsentText: null,
    });
    try {
      await this.follow(
        ai.chat.send(identity, { text, threadId: threadId ?? undefined, locale, timezone }, controller.signal),
        controller,
      );
    }
    catch (error) {
      if (!this.owns(controller)) return;
      if (!(error instanceof AiServiceError) || !error.runMayExist) {
        this.update({ messages: previous, unsentText: text });
        this.fail(error);
        return;
      }
      // The service may have taken the message: look before offering it again.
      const messages = await this.reload(controller);
      if (!this.owns(controller)) return;
      if (messages && messages.length <= previous.length) this.update({ unsentText: text });
      this.fail(error);
    }
  };

  private follow = async (
    events: AsyncGenerator<ChatEvent, void, undefined>,
    controller: AbortController,
  ): Promise<void> => {
    for await (const event of events) {
      if (!this.owns(controller)) return;
      switch (event.type) {
        case 'thread':
          this.update({ threadId: event.threadId });
          this.store({ threadId: event.threadId });
          this.options.onChanged?.();
          break;
        case 'run':
          this.runId = event.runId;
          this.store({ threadId: event.threadId, runId: event.runId });
          this.update({ canStop: true });
          break;
        case 'messages':
          this.update({ messages: event.messages, status: 'answering' });
          break;
        case 'reconnecting':
          this.update({ status: 'reconnecting' });
          break;
        case 'end':
          if (this.snapshot.threadId) this.store({ threadId: this.snapshot.threadId });
          this.runId = null;
          this.update({ canStop: false });
          if (event.needsReload) await this.reload(controller);
          if (!this.owns(controller)) return;
          this.update({ status: 'idle', incomplete: event.status !== 'success' });
          this.options.onChanged?.();
          return;
      }
    }
    if (this.owns(controller)) this.update({ status: 'idle', canStop: false });
  };

  private reload = async (controller: AbortController): Promise<ChatMessage[] | null> => {
    const { threadId } = this.snapshot;
    if (!threadId) return null;
    try {
      const messages = await this.options.ai.threads.getMessages(
        this.options.identity,
        threadId,
        controller.signal,
      );
      if (this.owns(controller)) this.update({ messages });
      return messages;
    }
    catch (error) {
      if (this.owns(controller)) this.update({ error });
      return null;
    }
  };

  private begin = (snapshot: ChatSnapshot): AbortController => {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.update(snapshot);
    return controller;
  };

  private owns = (controller: AbortController): boolean =>
    !this.disposed && this.controller === controller;

  private fail = (error: unknown): void => {
    this.update({ status: 'idle', canStop: false, error });
    this.options.onChanged?.();
  };

  // Written in order, so a late "run started" cannot overwrite its end.
  private store = (chat: { threadId: string; runId?: string }): void => {
    this.storing = this.storing
      .then(() => this.options.lastChats.set(this.key, chat))
      .catch(() => undefined);
  };

  private forget = (threadId: string): void => {
    this.storing = this.storing
      .then(async () => {
        const last = await this.options.lastChats.get(this.key);
        if (last?.threadId === threadId) await this.options.lastChats.delete(this.key);
      })
      .catch(() => undefined);
  };

  /** Drops a deleted chat. */
  public remove = (threadId: string): void => {
    this.forget(threadId);
    if (this.snapshot.threadId === threadId) this.startNew();
  };

  private update = (patch: Partial<ChatSnapshot>): void => {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach(listener => listener());
  };
}
