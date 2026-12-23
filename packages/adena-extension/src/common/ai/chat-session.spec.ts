import { AiServiceError, ChatEvent, ChatMessage, identityKey } from '@adena-wallet/ai-sdk';

import { AiLastChat, AiLastChatStore } from './ai-last-chat';
import { ChatSession } from './chat-session';

const identity = { chainId: 'onyx-1', owner: 'g1owner', signer: 'g1owner' };
const key = identityKey(identity);
const user: ChatMessage = { kind: 'user', id: 'h1', text: 'hi' };
const answer: ChatMessage = { kind: 'assistant', id: 'a1', text: 'hello' };
const thread: ChatEvent = { type: 'thread', threadId: 't1' };
const run: ChatEvent = { type: 'run', threadId: 't1', runId: 'r1' };
const messages: ChatEvent = { type: 'messages', messages: [user, answer] };
const end = (patch: Partial<Extract<ChatEvent, { type: 'end' }>> = {}): ChatEvent =>
  ({ type: 'end', status: 'success', needsReload: false, ...patch });

/** Yields the given events; an Error is thrown, a promise is waited for. */
const events = (...items: (ChatEvent | Error | Promise<unknown>)[]) =>
  async function* (): AsyncGenerator<ChatEvent, void, undefined> {
    for (const item of items) {
      if (item instanceof Error) throw item;
      if (item instanceof Promise) await item;
      else yield item;
    }
  };

const setup = (stored: AiLastChat | null = null) => {
  const chats = new Map<string, AiLastChat>(stored ? [[key, stored]] : []);
  const lastChats: AiLastChatStore = {
    get: async name => chats.get(name) ?? null,
    set: async (name, chat) => {
      chats.set(name, chat);
    },
    delete: async (name) => {
      chats.delete(name);
    },
  };
  const ai = {
    chat: { send: vi.fn(events()), resume: vi.fn(events()), cancel: vi.fn(async () => undefined) },
    threads: {
      list: vi.fn(),
      getMessages: vi.fn(async (): Promise<ChatMessage[]> => [user, answer]),
      rename: vi.fn(),
      delete: vi.fn(),
    },
  };
  const onChanged = vi.fn();
  const session = new ChatSession({ ai, identity, lastChats, onChanged });
  const settled = (): Promise<void> => vi.waitFor(() => expect(session.getSnapshot().status).toBe('idle'));
  return { ai, chats, onChanged, session, settled };
};

describe('ChatSession', () => {
  it('shows the message at once, streams the answer and forgets the finished run', async () => {
    const { ai, chats, session, settled, onChanged } = setup();
    ai.chat.send.mockImplementation(events(thread, run, messages, end()));

    expect(session.send(' hi ')).toBe(true);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', messages: [{ kind: 'user', text: 'hi' }] });
    await settled();

    expect(session.getSnapshot()).toMatchObject({ threadId: 't1', messages: [user, answer], error: null, incomplete: false });
    await vi.waitFor(() => expect(chats.get(key)).toEqual({ threadId: 't1' }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('takes one message at a time', async () => {
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, new Promise(() => undefined)));
    expect(session.send('one')).toBe(true);
    expect(session.send('two')).toBe(false);
    expect(ai.chat.send).toHaveBeenCalledTimes(1);
  });

  it('offers the text again when the service refused it', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(new AiServiceError('rate_limited', 'limit')));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [], unsentText: 'hi', error: { kind: 'rate_limited' } });
  });

  it.each([
    ['taken', [user, answer], null],
    ['not taken', [], 'hi'],
  ])('checks the chat after a lost response: %s', async (_name, reloaded, unsentText) => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, new AiServiceError('network', 'lost', { runMayExist: true })));
    ai.threads.getMessages.mockResolvedValue(reloaded as ChatMessage[]);
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: reloaded, unsentText });
    expect(ai.chat.send).toHaveBeenCalledTimes(1);
  });

  it('reloads the chat when part of the answer is missing', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, end({ status: 'error', needsReload: true })));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [user, answer], incomplete: true });
  });

  it('resumes an unfinished run without sending again', async () => {
    const { ai, session, settled } = setup({ threadId: 't1', runId: 'r1' });
    ai.chat.resume.mockImplementation(events(messages, end()));
    await session.open('t1');
    await settled();
    expect(ai.chat.resume).toHaveBeenCalledWith(identity, { threadId: 't1', runId: 'r1' }, expect.anything());
    expect(ai.chat.send).not.toHaveBeenCalled();
  });

  it('shows the messages when the stored run is gone', async () => {
    const { ai, chats, session } = setup({ threadId: 't1', runId: 'r1' });
    ai.chat.resume.mockImplementation(events(new AiServiceError('not_found', 'gone')));
    await session.open('t1');
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', error: null, messages: [user, answer] });
    await vi.waitFor(() => expect(chats.get(key)).toEqual({ threadId: 't1' }));
  });

  it('keeps the live answer when its own chat is opened', async () => {
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, run, new Promise(() => undefined)));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
    await session.open('t1');
    expect(session.getSnapshot().status).toBe('answering');
    expect(ai.threads.getMessages).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after another chat was opened', async () => {
    const { ai, session } = setup();
    let release = (): void => undefined;
    ai.chat.send.mockImplementation(events(thread, run, new Promise<void>(resolve => (release = resolve)), messages, end()));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
    ai.threads.getMessages.mockResolvedValue([]);
    await session.open('t2');
    release();
    await new Promise(resolve => setTimeout(resolve));
    expect(session.getSnapshot()).toMatchObject({ threadId: 't2', messages: [], status: 'idle' });
  });

  it('publishes nothing after it was disposed', async () => {
    const { ai, session } = setup();
    let release = (): void => undefined;
    ai.chat.send.mockImplementation(events(thread, new Promise<void>(resolve => (release = resolve)), messages));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().threadId).toBe('t1'));
    session.dispose();
    release();
    await new Promise(resolve => setTimeout(resolve));
    expect(session.getSnapshot().messages).toHaveLength(1);
    expect(session.send('again')).toBe(false);
  });

  it('stops the confirmed run, and can be tried again when that failed', async () => {
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, run, new Promise(() => undefined)));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
    ai.chat.cancel.mockRejectedValueOnce(new AiServiceError('network', 'lost'));
    await session.stop();
    expect(session.getSnapshot()).toMatchObject({ canStop: true, error: { kind: 'network' } });
    await session.stop();
    expect(ai.chat.cancel).toHaveBeenLastCalledWith(identity, { threadId: 't1', runId: 'r1' });
    expect(session.getSnapshot().canStop).toBe(false);
  });

  it('forgets a chat that no longer exists', async () => {
    const { ai, chats, session } = setup({ threadId: 't1' });
    ai.threads.getMessages.mockRejectedValue(new AiServiceError('not_found', 'gone'));
    await session.open('t1');
    expect(session.getSnapshot().error).toMatchObject({ kind: 'not_found' });
    await vi.waitFor(() => expect(chats.size).toBe(0));
  });
});
