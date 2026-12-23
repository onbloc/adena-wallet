import {
  type AdenaAi,
  AiServiceError,
  type ChatEvent,
  type ChatMessage,
  identityKey,
  type ProgressStep,
  type RunReference,
  type WalletIdentity,
} from '@adena-wallet/ai-sdk';

import { AiLastChatStore } from './ai-last-chat';

export type ChatStatus = 'idle' | 'loading' | 'answering' | 'reconnecting';

export interface ChatSnapshot {
  threadId: string | null;
  messages: ChatMessage[];
  status: ChatStatus;
  /** The steps of the running answer; empty unless the service sends them. */
  progress: ProgressStep[];
  /** The run can be stopped once the service has confirmed it. */
  canStop: boolean;
  error: unknown;
  /** The last run ended without a complete answer. */
  incomplete: boolean;
  /** Text that was not accepted; the input offers it again. */
  unsentText: string | null;
  /** Whether the last message arrived could not be checked. */
  maybeSent: boolean;
}

export const EMPTY_CHAT: ChatSnapshot = {
  threadId: null,
  messages: [],
  status: 'idle',
  progress: [],
  canStop: false,
  error: null,
  incomplete: false,
  unsentText: null,
  maybeSent: false,
};

const LOCAL_MESSAGE_ID = 'local-user-message';
// An answer whose run id is unknown can only be watched through the thread list.
const RUNNING_CHECK_MS = 3_000;
const MAX_RUNNING_CHECKS = 200;
const RUNNING_LIST_SIZE = 50;

// A card comes beside an answer, so a chat that ends with one still waits for its text.
const awaitsAnswer = (messages: readonly ChatMessage[]): boolean =>
  [...messages].reverse().find(({ kind }) => kind !== 'card')?.kind === 'user';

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
  private snapshot: ChatSnapshot = EMPTY_CHAT;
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
    this.update(EMPTY_CHAT);
  };

  public clearUnsentText = (): void => this.update({ unsentText: null });

  /** Loads a chat and follows its answer. The chat already open is left as it is unless `reload` is set. */
  public open = async (threadId: string, reload = false): Promise<void> => {
    if (this.disposed || (this.snapshot.threadId === threadId && !reload)) return;
    const controller = this.begin({ ...EMPTY_CHAT, threadId, status: 'loading' });
    const { ai, identity, lastChats } = this.options;
    try {
      const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      this.update({ messages });
      await this.storing;
      const runId = await lastChats.getRun(this.key, threadId).catch(() => null);
      if (!this.owns(controller)) return;
      this.storeThread(threadId);
      if (runId) {
        this.runId = runId;
        this.update({ status: 'answering', canStop: true });
        await this.resume({ threadId, runId }, controller);
        return;
      }
      if (awaitsAnswer(messages)) await this.waitForAnswer(threadId, controller);
      if (this.owns(controller)) {
        this.update({ status: 'idle', incomplete: awaitsAnswer(this.snapshot.messages) });
      }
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
      this.storeRun(run.threadId, null);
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

  /** Lets go of the chat at once and cancels its running answer; it stays in the history. */
  public discard = async (): Promise<void> => {
    const { threadId } = this.snapshot;
    const { runId } = this;
    this.startNew();
    if (!threadId) return;
    const { ai, identity, lastChats } = this.options;
    await this.storing;
    // While the chat is still loading its run is only known from storage.
    const running = runId ?? await lastChats.getRun(this.key, threadId).catch(() => null);
    this.storeRun(threadId, null);
    await this.storing;
    if (!running) return;
    try {
      await ai.chat.cancel(identity, { threadId, runId: running });
    }
    catch (error) {
      // Still running, so the next visit offers the chat again.
      this.storeRun(threadId, running);
      await this.storing;
      throw error;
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
      progress: [],
      canStop: false,
      error: null,
      incomplete: false,
      unsentText: null,
      maybeSent: false,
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
        // The service deletes chats after a while.
        if (threadId && error instanceof AiServiceError && error.kind === 'not_found') this.forget(threadId);
        this.fail(error);
        return;
      }
      await this.checkSent(text, previous, error, controller);
    }
  };

  /** The service may have taken the message: a second send would cost another request. */
  private checkSent = async (
    text: string,
    previous: readonly ChatMessage[],
    error: unknown,
    controller: AbortController,
  ): Promise<void> => {
    const { ai, identity } = this.options;
    const { threadId } = this.snapshot;
    const known = new Set(previous.map(({ id }) => id));
    try {
      if (!threadId) throw error;
      await this.waitForAnswer(threadId, controller);
      const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      this.update({ messages });
      if (messages.some(message => message.kind === 'user' && message.text === text && !known.has(message.id))) {
        this.update({ status: 'idle', canStop: false, incomplete: awaitsAnswer(messages) });
        this.options.onChanged?.();
        return;
      }
      this.update({ unsentText: text });
    }
    catch (reason) {
      if (!this.owns(controller)) return;
      if (threadId && reason instanceof AiServiceError && reason.kind === 'not_found') {
        // The chat is gone together with whatever answered it.
        this.forget(threadId);
        this.update({ messages: [...previous], unsentText: text });
        this.fail(reason);
        return;
      }
      this.update({ maybeSent: true });
    }
    this.fail(error);
  };

  /** Follows a running answer whose run id is unknown; returns once it is not running. */
  private waitForAnswer = async (threadId: string, controller: AbortController): Promise<void> => {
    const { ai, identity } = this.options;
    for (let check = 0; check < MAX_RUNNING_CHECKS; check++) {
      const threads = await ai.threads.list(identity, { limit: RUNNING_LIST_SIZE }, controller.signal);
      if (!this.owns(controller)) return;
      if (!threads.some(({ id, isRunning }) => id === threadId && isRunning)) {
        if (check > 0) await this.reload(controller);
        return;
      }
      this.update({ status: 'answering', canStop: false });
      await new Promise(resolve => setTimeout(resolve, RUNNING_CHECK_MS));
      if (!this.owns(controller)) return;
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
          this.storeThread(event.threadId);
          this.options.onChanged?.();
          break;
        case 'run':
          this.runId = event.runId;
          this.storeRun(event.threadId, event.runId);
          this.update({ canStop: true });
          break;
        case 'messages':
          this.update({ messages: event.messages, status: 'answering' });
          break;
        case 'progress':
          this.update(event.steps.length > 0
            ? { progress: event.steps, status: 'answering' }
            : { progress: [] });
          break;
        case 'reconnecting':
          this.update({ status: 'reconnecting' });
          break;
        case 'end':
          if (this.snapshot.threadId) this.storeRun(this.snapshot.threadId, null);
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
  private store = (write: (lastChats: AiLastChatStore) => Promise<void>): void => {
    this.storing = this.storing.then(() => write(this.options.lastChats)).catch(() => undefined);
  };

  private storeThread = (threadId: string): void =>
    this.store(lastChats => lastChats.setThread(this.key, threadId));

  private storeRun = (threadId: string, runId: string | null): void =>
    this.store(lastChats => lastChats.setRun(this.key, threadId, runId));

  private forget = (threadId: string): void =>
    this.store(lastChats => lastChats.forget(this.key, threadId));

  /** Drops a deleted chat. */
  public remove = (threadId: string): void => {
    this.forget(threadId);
    if (this.snapshot.threadId === threadId) this.startNew();
  };

  private update = (patch: Partial<ChatSnapshot>): void => {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    // However a run ends, its steps go with it.
    if (this.snapshot.status !== 'answering' && this.snapshot.progress.length > 0) {
      this.snapshot = { ...this.snapshot, progress: [] };
    }
    this.listeners.forEach(listener => listener());
  };
}
