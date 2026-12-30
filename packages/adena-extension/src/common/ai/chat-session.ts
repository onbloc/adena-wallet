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
import { secretInMessage } from './secret-text';
import { unlinkGoneThread } from './thread-results';
import { threadSyncStore } from './thread-sync-store';

export type ChatStatus = 'idle' | 'loading' | 'answering' | 'reconnecting';

export interface ChatSnapshot {
  threadId: string | null;
  messages: ChatMessage[];
  status: ChatStatus;
  /** The steps of the running answer; empty unless the service sends them. */
  progress: ProgressStep[];
  /** The request as the service restated it, while its steps are shown. */
  understood: string | null;
  /** The run can be stopped once the service has confirmed it. */
  canStop: boolean;
  error: unknown;
  /** The last run ended without a complete answer. */
  incomplete: boolean;
  /** Text that was not accepted; the input offers it again. */
  unsentText: string | null;
  /** Whether the last message arrived could not be checked. */
  maybeSent: boolean;
  /** Ids of the answers the running run is still writing. */
  unfinished: string[];
  /** Proposals sent from here whose result the AI may still reply to. */
  awaited: string[];
}

export const EMPTY_CHAT: ChatSnapshot = {
  threadId: null,
  messages: [],
  status: 'idle',
  progress: [],
  understood: null,
  canStop: false,
  error: null,
  incomplete: false,
  unsentText: null,
  maybeSent: false,
  unfinished: [],
  awaited: [],
};

const LOCAL_MESSAGE_ID = 'local-user-message';
// A run the stream was lost for is watched by asking for it.
const RUNNING_CHECK_MS = 3_000;
const MAX_RUNNING_CHECKS = 200;
// React gives up when events of one read each update the screen, so streaming ones are spaced out.
const STREAM_NOTIFY_MS = 50;

// A card comes beside an answer, so a chat that ends with one still waits for its text.
const awaitsAnswer = (messages: readonly ChatMessage[]): boolean =>
  [...messages].reverse().find(({ kind }) => kind !== 'card')?.kind === 'user';

export interface SendOptions {
  typed?: boolean;
  fromCard?: boolean;
  /** What was typed when it differs from the message; put back in the input when that is refused. */
  offerBack?: string;
  /** The user confirmed the 64 hex characters in it, or the chat already holds the text. */
  confirmed?: boolean;
}

/** A message whose response was lost, with the ids the chat had before it. */
interface UncheckedMessage {
  threadId: string;
  text: string;
  /** Before the wallet added the address of a saved name. */
  request: string;
  known: ReadonlySet<string>;
  error: unknown;
}

const questionCount = (messages: readonly ChatMessage[]): number =>
  messages.filter(({ kind }) => kind === 'user').length;

const holds = (
  messages: readonly ChatMessage[],
  { text, known }: Pick<UncheckedMessage, 'text' | 'known'>,
): boolean =>
  messages.some(message => message.kind === 'user' && message.text === text && !known.has(message.id));

/** Text can arrive before the first full state, which is the one that holds the questions too. */
const withEarlier = (messages: ChatMessage[], before: readonly ChatMessage[]): ChatMessage[] => {
  if (messages.some(({ kind }) => kind === 'user')) return messages;
  const ids = new Set(messages.map(({ id }) => id));
  return [...before.filter(({ id }) => !ids.has(id)), ...messages];
};

const isSameButText = (before: ChatMessage, after: ChatMessage): boolean =>
  before === after || (before.kind === 'assistant' && after.kind === 'assistant' && before.id === after.id);

/** Only the progress or the text of the running answer changed, which the screen can show a little later. */
const isStreamUpdate = (previous: ChatSnapshot, next: ChatSnapshot): boolean => {
  if (previous.status !== 'answering') return false;
  const keys = Object.keys(next) as (keyof ChatSnapshot)[];
  // `unfinished` changes only when a message joins, which is checked below.
  const streamed: (keyof ChatSnapshot)[] = ['messages', 'progress', 'understood', 'unfinished'];
  if (keys.some(key => !streamed.includes(key) && previous[key] !== next[key])) return false;
  return previous.messages.length === next.messages.length
    && next.messages.every((message, index) => isSameButText(previous.messages[index], message));
};

export interface ChatSessionOptions {
  ai: Pick<AdenaAi, 'chat' | 'threads'>;
  identity: WalletIdentity;
  lastChats: AiLastChatStore;
  /** Called when the thread list or the request allowance changed. */
  onChanged?: () => void;
  locale?: string;
  timezone?: string;
  /** Adds the saved address to a request that names its recipient. */
  addRecipient?: (text: string) => Promise<string>;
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
  // The run a cancellation was asked for, so that it is not offered again.
  private stopping: string | null = null;
  // Kept until the chat holds it: a lost request may still be on its way.
  private unchecked: UncheckedMessage | null = null;
  // Transactions sent from here by their proposal, with the number of questions at that time.
  private readonly expected = new Map<string, { threadId: string; questions: number }>();
  // Those whose result did not reach the service. It is tried again later, but nothing waits for that.
  private readonly unreported = new Set<string>();
  // Recorded results the AI still has to reply to, one after the other.
  private readonly ready = new Map<string, { threadId: string; questions: number }>();
  // Counts the times a chat was asked for, to tell whether one is wanted again.
  private opens = 0;
  private discarding = false;
  // What the user typed, by the id of the message that has the address of a saved name added.
  private readonly typedTexts = new Map<string, string>();
  // Sent with an added address, until the chat holds the message. Dropped when it is refused.
  private enriched: Pick<UncheckedMessage, 'text' | 'request' | 'known'> | null = null;
  // Text no input has taken yet, by the chat it was written in; null is a new one.
  private readonly drafts = new Map<string | null, string>();
  private disposed = false;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private notifyPending = false;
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
    this.stopNotifyTimer();
    this.listeners.clear();
  };

  /** `keepsInput`: the input holds text already, so a waiting draft is left for another new chat. */
  public startNew = ({ keepsInput = false } = {}): void => {
    this.setAside();
    this.ready.clear();
    this.controller?.abort();
    this.controller = null;
    this.runId = null;
    this.enriched = null;
    this.update({ ...EMPTY_CHAT, unsentText: keepsInput ? null : this.takeDraft(null) });
  };

  public clearUnsentText = (): void => this.update({ unsentText: null });

  /** Before the snapshot is replaced: text the input has not taken waits for its chat. */
  private setAside = (): void => {
    const { threadId, unsentText, error, maybeSent } = this.snapshot;
    if (unsentText === null) return;
    // What a chat that is gone gave back can only go to a new one.
    const gone = !maybeSent && error instanceof AiServiceError && error.kind === 'not_found';
    this.drafts.set(gone ? null : threadId, unsentText);
  };

  private takeDraft = (threadId: string | null): string | null => {
    const draft = this.drafts.get(threadId) ?? null;
    this.drafts.delete(threadId);
    return draft;
  };

  /** Loads a chat and follows its answer. The chat already open is left as it is unless `reload` is set. */
  public open = async (threadId: string, reload = false): Promise<void> => {
    this.opens++;
    if (this.disposed || (this.snapshot.threadId === threadId && !reload)) return;
    if (this.snapshot.threadId !== threadId) {
      this.ready.clear();
      this.enriched = null;
    }
    this.runId = null;
    this.setAside();
    const controller = this.begin({
      ...EMPTY_CHAT, threadId, status: 'loading', unsentText: this.takeDraft(threadId),
    });
    const { ai, identity, lastChats } = this.options;
    try {
      const unchecked = this.unchecked?.threadId === threadId ? this.unchecked : null;
      const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      this.update({ messages });
      await this.storing;
      const runId = await lastChats.getRun(this.key, threadId).catch(() => null);
      if (!this.owns(controller)) return;
      this.storeThread(threadId);
      if (runId) {
        this.runId = runId;
        this.update({ status: 'answering', canStop: this.stopping !== runId });
        await this.resume({ threadId, runId }, controller);
      }
      else {
        // A lost request may have started a run that the chat does not show yet.
        if (unchecked || awaitsAnswer(messages)) await this.recover(threadId, controller);
        // So may the reply to a transaction, which comes without a question.
        else if (messages.some(({ kind }) => kind === 'proposal')) await this.recoverReply(threadId, controller);
        if (this.owns(controller)) {
          this.update({ status: 'idle', incomplete: awaitsAnswer(this.snapshot.messages) });
        }
      }
      if (unchecked && this.owns(controller) && this.keepUnchecked(unchecked)) {
        this.update({ error: unchecked.error });
      }
    }
    catch (error) {
      if (!this.owns(controller)) return;
      if (error instanceof AiServiceError && error.kind === 'not_found') {
        this.forget(threadId);
        // The chat is gone, so a message lost on the way to it can be sent to a new one.
        if (this.unchecked?.threadId === threadId) {
          this.update({ unsentText: this.unchecked.request });
          this.unchecked = null;
        }
      }
      if (this.unchecked?.threadId === threadId) this.keepUnchecked(this.unchecked);
      this.fail(error);
    }
    finally {
      this.goOn(controller);
    }
  };

  private resume = async (run: RunReference, controller: AbortController): Promise<void> => {
    const { ai, identity } = this.options;
    try {
      await this.follow(ai.chat.resume(identity, run, controller.signal), controller);
    }
    catch (error) {
      if (!(error instanceof AiServiceError) || !this.owns(controller)) throw error;
      if (error.kind === 'not_found') {
        // The run is gone but the chat is not; the messages say how it ended.
        this.runId = null;
        this.clearRun(run.threadId, run.runId);
        await this.reload(controller);
        if (this.owns(controller)) this.update({ status: 'idle', canStop: false });
        return;
      }
      if (!error.runMayExist) throw error;
      await this.recover(run.threadId, controller).catch(() => {
        throw error;
      });
      if (!this.owns(controller)) return;
      this.update({ status: 'idle', canStop: false, incomplete: awaitsAnswer(this.snapshot.messages) });
      this.options.onChanged?.();
    }
  };

  /**
   * Returns false when the message was not taken: an answer is still coming, or it
   * holds a secret. Saved names are looked up only in what the user typed. A card keeps
   * its own answer, so one that is refused is not offered in the input.
   */
  public send = (
    text: string,
    { typed = false, fromCard = false, offerBack, confirmed = false }: SendOptions = {},
  ): boolean => {
    const trimmed = text.trim();
    if (this.disposed || !trimmed || this.snapshot.status !== 'idle') return false;
    const written = offerBack ?? (typed ? trimmed : '');
    // Before anything is shown or sent: a new thread is named after the text.
    if (secretInMessage(trimmed, confirmed ? '' : written)) return false;
    this.sendMessage(trimmed, typed, fromCard, offerBack).catch(() => undefined);
    return true;
  };

  /** Without the line this session added; one that may have been typed stays. */
  public typedText = ({ id, text }: { id: string; text: string }): string => {
    if (id === LOCAL_MESSAGE_ID && this.enriched?.text === text) return this.enriched.request;
    return this.typedTexts.get(id) ?? text;
  };

  /** The user sends this proposal from here, so the chat goes on once its result is known. */
  public expectResult = (proposalId: string): void => {
    const { threadId, messages } = this.snapshot;
    if (threadId) this.expected.set(proposalId, { threadId, questions: questionCount(messages) });
    this.unreported.delete(proposalId);
    this.syncAwaited();
  };

  public dropResult = (proposalId: string): void => {
    this.expected.delete(proposalId);
    this.ready.delete(proposalId);
    this.syncAwaited();
  };

  /** The result could not be recorded now. A later report can still have the AI reply to it. */
  public reportFailed = (proposalId: string): void => {
    this.unreported.add(proposalId);
    this.syncAwaited();
  };

  public expectsResult = (proposalId: string): boolean => this.expected.has(proposalId);

  /**
   * Has the AI reply to a result the service has recorded, at most once. It costs
   * a request, so not when another chat is open or the user has gone on in this one.
   * While an answer is coming the result waits for its end.
   */
  public followUp = (proposalId: string): void => {
    const expected = this.expected.get(proposalId);
    this.expected.delete(proposalId);
    this.unreported.delete(proposalId);
    const stopping = this.runId !== null && this.stopping === this.runId;
    if (expected && !stopping && !this.discarding) {
      this.ready.set(proposalId, expected);
      this.replyToNext();
    }
    // After the reply has started, so that nothing shows as over in between.
    this.syncAwaited();
  };

  private awaitedIds = (): string[] => {
    const ids = [...this.expected.keys(), ...this.ready.keys()].filter(id => !this.unreported.has(id));
    const { awaited } = this.snapshot;
    return ids.length === awaited.length && ids.every(id => awaited.includes(id)) ? awaited : ids;
  };

  /** For a change that comes without an update of the chat. */
  private syncAwaited = (): void => {
    if (this.awaitedIds() !== this.snapshot.awaited) this.update({});
  };

  private replyToNext = (): void => {
    for (const [proposalId, { threadId, questions }] of this.ready) {
      // Checked only when idle: a chat that is loading has no messages to count yet.
      if (this.disposed || this.snapshot.status !== 'idle') return;
      this.ready.delete(proposalId);
      if (threadId !== this.snapshot.threadId || this.unchecked) continue;
      if (questionCount(this.snapshot.messages) !== questions) continue;
      this.runFollowUp(threadId, proposalId, questions).catch(console.warn);
    }
  };

  /** After an operation ended. A reply would hide its error, so the results wait then. */
  private goOn = (controller: AbortController): void => {
    if (this.owns(controller) && this.snapshot.error === null) this.replyToNext();
    this.syncAwaited();
  };

  public stop = async (): Promise<void> => {
    const { threadId } = this.snapshot;
    const { runId, controller } = this;
    if (!threadId || !runId || !controller) return;
    this.stopping = runId;
    // Another reply must not start in place of the stopped one.
    this.ready.clear();
    this.update({ canStop: false });
    try {
      await this.options.ai.chat.cancel(this.options.identity, { threadId, runId });
    }
    catch (error) {
      this.stopping = null;
      if (this.owns(controller) && this.runId === runId) this.update({ canStop: true, error });
    }
  };

  /**
   * Cancels the running answer of the chat, then lets go of it; it stays in the
   * history. When that fails the chat stays as it is, since the answer goes on.
   */
  public discard = async (): Promise<void> => {
    this.discarding = true;
    this.ready.clear();
    try {
      await this.cancelAndLeave();
    }
    finally {
      this.discarding = false;
    }
  };

  private cancelAndLeave = async (): Promise<void> => {
    const { threadId, status, messages } = this.snapshot;
    const { runId, controller, opens } = this;
    if (!threadId) {
      this.startNew();
      return;
    }
    const { ai, identity, lastChats } = this.options;
    await this.storing;
    // While the chat is still loading its run is only known from storage.
    let running = runId ?? await lastChats.getRun(this.key, threadId).catch(() => null);
    if (!running && (status !== 'idle' || awaitsAnswer(messages))) {
      running = (await ai.chat.findActiveRun(identity, threadId))?.runId ?? null;
      // A message still on its way may start a run after this answer.
      if (!running && status !== 'idle' && messages[messages.length - 1]?.id === LOCAL_MESSAGE_ID) {
        throw new AiServiceError('unavailable', 'The answer has not started yet');
      }
    }
    if (running) {
      try {
        await ai.chat.cancel(identity, { threadId, runId: running });
      }
      catch (error) {
        if (!(error instanceof AiServiceError) || error.kind !== 'not_found') throw error;
      }
    }
    if (running) this.clearRun(threadId, running);
    // The chat may have been opened again, or a newer message sent, meanwhile.
    if (this.controller === controller && this.opens === opens) this.startNew();
    await this.storing;
  };

  private sendMessage = async (
    request: string,
    typed: boolean,
    fromCard: boolean,
    offerBack = request,
  ): Promise<void> => {
    const { ai, identity, locale, timezone } = this.options;
    // An unchecked message is left to the service, whose messages hold it if it arrived.
    const previous = this.snapshot.messages.filter(({ id }) => id !== LOCAL_MESSAGE_ID);
    const { threadId } = this.snapshot;
    this.setAside();
    this.runId = null;
    this.unchecked = null;
    this.enriched = null;
    const withText = (text: string): ChatMessage[] => [...previous, { kind: 'user', id: LOCAL_MESSAGE_ID, text }];
    const controller = this.begin({
      ...this.snapshot,
      messages: withText(request),
      status: 'answering',
      progress: [],
      understood: null,
      canStop: false,
      error: null,
      incomplete: false,
      unsentText: null,
      maybeSent: false,
    });
    let text = request;
    if (typed && this.options.addRecipient) {
      // Without the saved addresses the AI asks for the address.
      text = await this.options.addRecipient(request).catch(() => request);
      if (!this.owns(controller)) {
        // Nothing was sent, so the text goes back to the input of its own chat.
        if (this.snapshot.threadId === threadId) this.update({ unsentText: request });
        else this.drafts.set(threadId, request);
        return;
      }
      if (text !== request) this.update({ messages: withText(text) });
    }
    if (text !== request) this.enriched = { text, request, known: new Set(previous.map(({ id }) => id)) };
    try {
      await this.follow(
        ai.chat.send(
          identity,
          { text, title: text === request ? undefined : request, threadId: threadId ?? undefined, locale, timezone },
          controller.signal,
        ),
        controller,
      );
    }
    catch (error) {
      if (!this.owns(controller)) return;
      if (error instanceof AiServiceError && error.runMayExist) {
        await this.checkSent({ text, request }, previous, error, controller);
        return;
      }
      // The service deletes chats after a while, and the cards in them cannot be used then.
      const deleted = threadId !== null && error instanceof AiServiceError && error.kind === 'not_found';
      // A confirmed run has the message: offering the text again would send it twice.
      if (!this.runId) {
        this.enriched = null;
        // A new chat has no card to answer, so it gets the whole message.
        this.update({ messages: previous, unsentText: deleted ? request : fromCard ? null : offerBack });
      }
      if (deleted) this.forget(threadId);
      this.fail(error);
    }
    finally {
      this.goOn(controller);
    }
  };

  /** Nothing the user wrote is lost when it fails, and the result is on screen, so no error is shown. */
  private runFollowUp = async (threadId: string, proposalId: string, questions: number): Promise<void> => {
    const { ai, identity, locale, timezone } = this.options;
    this.runId = null;
    const controller = this.begin({
      ...this.snapshot,
      status: 'answering',
      progress: [],
      understood: null,
      canStop: false,
      error: null,
      incomplete: false,
    });
    try {
      // Another window can have gone on in this chat. The run is looked for last: a question
      // sent while the messages are read is not in them, but its run is already there.
      const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
      const active = await ai.chat.findActiveRun(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      this.update({ messages });
      if (active || this.discarding || questionCount(messages) !== questions) {
        if (active) await this.recover(threadId, controller);
        if (this.owns(controller)) this.update({ status: 'idle', canStop: false });
        return;
      }
      await this.follow(
        ai.chat.followUp(identity, { threadId, proposalId, locale, timezone }, controller.signal),
        controller,
      );
    }
    catch (error) {
      if (!this.owns(controller)) return;
      console.warn(error);
      if (error instanceof AiServiceError && error.runMayExist) {
        await this.recover(threadId, controller).catch((reason: unknown) => {
          console.warn(reason);
          // The run may still be going, so no other one is started beside it.
          if (this.owns(controller)) this.ready.clear();
        });
        if (!this.owns(controller)) return;
      }
      this.update({ status: 'idle', canStop: false });
      this.options.onChanged?.();
    }
    finally {
      this.goOn(controller);
    }
  };

  /**
   * The service may have taken the message, and may still take it: finding none
   * does not show that it was refused, so the text is not offered for a resend.
   */
  private checkSent = async (
    { text, request }: Pick<UncheckedMessage, 'text' | 'request'>,
    previous: readonly ChatMessage[],
    error: unknown,
    controller: AbortController,
  ): Promise<void> => {
    const { threadId } = this.snapshot;
    const sent = { text, request, known: new Set(previous.map(({ id }) => id)) };
    const local = this.snapshot.messages.filter(({ id }) => id === LOCAL_MESSAGE_ID);
    try {
      if (!threadId) throw error;
      await this.recover(threadId, controller);
      if (!this.owns(controller)) return;
      const { messages } = this.snapshot;
      if (holds(messages, sent)) {
        this.update({ status: 'idle', canStop: false, incomplete: awaitsAnswer(messages) });
        this.options.onChanged?.();
        return;
      }
      this.update({ messages: [...messages, ...local] });
    }
    catch (reason) {
      if (!this.owns(controller)) return;
      if (threadId && reason instanceof AiServiceError && reason.kind === 'not_found') {
        // The chat is gone together with whatever answered it.
        this.forget(threadId);
        this.update({ messages: [...previous], unsentText: request });
        this.fail(reason);
        return;
      }
    }
    if (threadId) this.unchecked = { threadId, ...sent, error };
    this.update({ maybeSent: true });
    this.fail(error);
  };

  /**
   * After the chat was read again: a message it does not hold stays on screen as
   * unchecked, since nothing shows it was refused. Returns whether that is so.
   */
  private keepUnchecked = (unchecked: UncheckedMessage): boolean => {
    const { messages } = this.snapshot;
    if (holds(messages, unchecked)) {
      this.unchecked = null;
      return false;
    }
    const local: ChatMessage = { kind: 'user', id: LOCAL_MESSAGE_ID, text: unchecked.text };
    this.update({ messages: [...messages, local], maybeSent: true });
    return true;
  };

  /** Watches the thread until no run of it is left, then reads how it ended. */
  private recover = async (threadId: string, controller: AbortController): Promise<void> => {
    const { ai, identity } = this.options;
    for (let check = 0; check < MAX_RUNNING_CHECKS; check++) {
      const run = await ai.chat.findActiveRun(identity, threadId, controller.signal);
      if (!this.owns(controller)) return;
      if (!run) {
        if (this.runId) this.clearRun(threadId, this.runId);
        this.runId = null;
        // Read after the run was seen to be over, so the answer is in it.
        const messages = await ai.threads.getMessages(identity, threadId, controller.signal);
        if (this.owns(controller)) this.update({ messages, canStop: false });
        return;
      }
      if (this.runId !== run.runId) {
        this.runId = run.runId;
        this.storeRun(threadId, run.runId);
      }
      this.update({ status: 'answering', canStop: this.stopping !== run.runId });
      await new Promise(resolve => setTimeout(resolve, RUNNING_CHECK_MS));
      if (!this.owns(controller)) return;
    }
    throw new AiServiceError('unavailable', 'The answer is still running');
  };

  /** For a chat that can be read and waits for nothing: not knowing of a run is no error there. */
  private recoverReply = async (threadId: string, controller: AbortController): Promise<void> => {
    try {
      await this.recover(threadId, controller);
    }
    catch (error) {
      // Once a run was seen, what is on screen lacks its answer.
      if (!this.owns(controller) || this.snapshot.status !== 'loading') throw error;
      console.warn(error);
    }
  };

  private follow = async (
    events: AsyncGenerator<ChatEvent, void, undefined>,
    controller: AbortController,
  ): Promise<void> => {
    const before = this.snapshot.messages;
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
          this.update({ canStop: this.stopping !== event.runId });
          break;
        case 'messages': {
          const messages = withEarlier(event.messages, before);
          const known = new Set(before.map(({ id }) => id));
          const unfinished = messages
            .filter(({ kind, id }) => kind === 'assistant' && !known.has(id))
            .map(({ id }) => id);
          this.update({ messages, unfinished, status: 'answering' });
          break;
        }
        case 'progress':
          this.update(event.steps.length > 0
            ? { progress: event.steps, understood: event.understood ?? null, status: 'answering' }
            : { progress: [], understood: null });
          break;
        case 'reconnecting':
          this.update({ status: 'reconnecting' });
          break;
        case 'end':
          if (this.snapshot.threadId && this.runId) this.clearRun(this.snapshot.threadId, this.runId);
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

  private storeRun = (threadId: string, runId: string): void =>
    this.store(lastChats => lastChats.setRun(this.key, threadId, runId));

  private clearRun = (threadId: string, runId: string): void =>
    this.store(lastChats => lastChats.clearRun(this.key, threadId, runId));

  /** For a chat that is gone: nothing of it is waited for or kept, and its records are unlinked. */
  private forget = (threadId: string): void => {
    this.drafts.delete(threadId);
    for (const replies of [this.expected, this.ready]) {
      for (const [proposalId, reply] of replies) {
        if (reply.threadId === threadId) replies.delete(proposalId);
      }
    }
    this.store(async (lastChats) => {
      // Marked first, so that the sync tries an unlink again that fails or is cut short.
      await threadSyncStore.markGone(this.key, threadId)
        .then(() => threadSyncStore.clearDeletingAll(this.key, threadId))
        .catch(console.warn);
      await unlinkGoneThread({ identity: this.options.identity, key: this.key }, threadId).catch(console.warn);
      await lastChats.forget(this.key, threadId);
    });
    this.syncAwaited();
  };

  /** Drops a deleted chat. */
  public remove = (threadId: string): void => {
    // Left first, so that what is set aside then is dropped too.
    if (this.snapshot.threadId === threadId) this.startNew();
    this.forget(threadId);
  };

  private noteAccepted = (messages: readonly ChatMessage[]): void => {
    if (!this.enriched) return;
    const { text, request, known } = this.enriched;
    const accepted = [...messages].reverse().find(message =>
      message.kind === 'user' && message.text === text && message.id !== LOCAL_MESSAGE_ID && !known.has(message.id));
    if (!accepted) return;
    this.typedTexts.set(accepted.id, request);
    this.enriched = null;
  };

  private update = (patch: Partial<ChatSnapshot>): void => {
    if (this.disposed) return;
    const previous = this.snapshot;
    this.snapshot = { ...this.snapshot, ...patch, awaited: this.awaitedIds() };
    if (patch.messages) this.noteAccepted(patch.messages);
    // However a run ends, its steps go with it.
    if (this.snapshot.status !== 'answering' && this.snapshot.progress.length > 0) {
      this.snapshot = { ...this.snapshot, progress: [], understood: null };
    }
    // An answer that ended, however it did, is shown as it is.
    if (this.snapshot.status !== 'answering' && this.snapshot.status !== 'reconnecting') {
      if (this.snapshot.unfinished.length > 0) this.snapshot = { ...this.snapshot, unfinished: [] };
    }
    if (isStreamUpdate(previous, this.snapshot)) {
      this.notifySoon();
      return;
    }
    // Anything else is shown at once, and takes what was waiting along.
    this.stopNotifyTimer();
    this.notify();
  };

  /** At once after a quiet moment, then at most once per interval. */
  private notifySoon = (): void => {
    if (this.notifyTimer !== null) {
      this.notifyPending = true;
      return;
    }
    this.notify();
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      if (!this.notifyPending) return;
      this.notifyPending = false;
      this.notifySoon();
    }, STREAM_NOTIFY_MS);
  };

  private stopNotifyTimer = (): void => {
    if (this.notifyTimer !== null) clearTimeout(this.notifyTimer);
    this.notifyTimer = null;
    this.notifyPending = false;
  };

  /** A screen that fails to update must not end the answer; it is told once more. */
  private notify = (retry = true): void => {
    this.listeners.forEach((listener) => {
      try {
        listener();
      }
      catch (error) {
        console.warn(error);
        if (retry) setTimeout(() => this.notify(false), STREAM_NOTIFY_MS);
      }
    });
  };
}
