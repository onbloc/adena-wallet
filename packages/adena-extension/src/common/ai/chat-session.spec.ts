import { AiServiceError, ChatEvent, ChatMessage, ChatThread, identityKey, RunReference } from '@adena-wallet/ai-sdk';

import { aiLastChatStore } from './ai-last-chat';
import { ChatSession } from './chat-session';
import { installFakeChrome, removeFakeChrome } from './testing/fake-chrome';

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

const active: RunReference = { threadId: 't1', runId: 'r1' };
const lost = (): AiServiceError => new AiServiceError('network', 'lost', { runMayExist: true });

const setup = () => {
  const ai = {
    chat: {
      send: vi.fn(events()),
      followUp: vi.fn(events()),
      resume: vi.fn(events()),
      cancel: vi.fn(async () => undefined),
      findActiveRun: vi.fn(async (): Promise<RunReference | null> => null),
    },
    threads: {
      list: vi.fn(async (): Promise<ChatThread[]> => []),
      getMessages: vi.fn(async (): Promise<ChatMessage[]> => [user, answer]),
      rename: vi.fn(),
      get: vi.fn(),
      addOutcome: vi.fn(),
      setActed: vi.fn(),
      delete: vi.fn(),
    },
  };
  const onChanged = vi.fn();
  const session = new ChatSession({ ai, identity, lastChats: aiLastChatStore, onChanged });
  const settled = (): Promise<void> => vi.waitFor(() => expect(session.getSnapshot().status).toBe('idle'));
  return { ai, onChanged, session, settled };
};

describe('ChatSession', () => {
  beforeEach(() => {
    installFakeChrome();
  });

  afterEach(() => {
    vi.useRealTimers();
    removeFakeChrome();
  });

  it('shows the message at once, streams the answer and forgets the finished run', async () => {
    const { ai, session, settled, onChanged } = setup();
    ai.chat.send.mockImplementation(events(thread, run, messages, end()));

    expect(session.send(' hi ')).toBe(true);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', messages: [{ kind: 'user', text: 'hi' }] });
    await settled();

    expect(session.getSnapshot()).toMatchObject({ threadId: 't1', messages: [user, answer], error: null, incomplete: false });
    await vi.waitFor(async () => {
      expect(await aiLastChatStore.getThread(key)).toBe('t1');
      expect(await aiLastChatStore.getRun(key, 't1')).toBeNull();
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it('keeps the earlier messages while only text of the next answer has arrived', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, messages, end()));
    session.send('hi');
    await settled();
    const text: ChatMessage = { kind: 'assistant', id: 'a2', text: 'So' };
    ai.chat.send.mockImplementation(events(run, { type: 'messages', messages: [text] }, new Promise(() => undefined)));
    session.send('more');
    await vi.waitFor(() => expect(session.getSnapshot().messages).toMatchObject([
      user, answer, { kind: 'user', text: 'more' }, text,
    ]));
  });

  describe('after a transaction', () => {
    const reply: ChatMessage = { kind: 'assistant', id: 'a2', text: 'Sent' };
    const start = async () => {
      const context = setup();
      await context.session.open('t1');
      context.ai.chat.followUp.mockImplementation(events(
        { ...run, runId: 'r2' } as ChatEvent, { type: 'messages', messages: [user, answer, reply] }, end(),
      ));
      context.session.expectResult('p1');
      return context;
    };

    it('goes on from its result, once', async () => {
      const { ai, session, settled } = await start();
      session.followUp('p1');
      session.followUp('p1');
      expect(session.getSnapshot()).toMatchObject({ status: 'answering', messages: [user, answer] });
      await settled();
      expect(session.getSnapshot().messages).toEqual([user, answer, reply]);
      session.followUp('p1');
      expect(ai.chat.followUp).toHaveBeenCalledTimes(1);
      expect(ai.chat.followUp).toHaveBeenCalledWith(
        identity, expect.objectContaining({ threadId: 't1', proposalId: 'p1' }), expect.anything(),
      );
    });

    it('names the result as awaited until its reply has started, with no idle moment between', async () => {
      const { session, settled } = await start();
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', awaited: ['p1'] });
      const over: boolean[] = [];
      session.subscribe(() => {
        const { status, awaited, messages } = session.getSnapshot();
        if (status === 'idle' && awaited.length === 0) over.push(messages.includes(reply));
      });
      session.followUp('p1');
      expect(session.getSnapshot()).toMatchObject({ status: 'answering', awaited: [] });
      await settled();
      expect(over.length).toBeGreaterThan(0);
      expect(over).not.toContain(false);
    });

    it('does not await a result that could not be reported, but still replies to it later', async () => {
      const { ai, session, settled } = await start();
      session.reportFailed('p1');
      expect(session.getSnapshot().awaited).toEqual([]);
      session.followUp('p1');
      await settled();
      expect(ai.chat.followUp).toHaveBeenCalledTimes(1);
    });

    it('awaits nothing more once the result is dropped', async () => {
      const { session } = await start();
      const seen = vi.fn();
      session.subscribe(seen);
      session.dropResult('p1');
      expect(session.getSnapshot().awaited).toEqual([]);
      expect(seen).toHaveBeenCalledTimes(1);
      session.dropResult('p1');
      expect(seen).toHaveBeenCalledTimes(1);
    });

    it.each<[string, (context: Awaited<ReturnType<typeof start>>) => unknown]>([
      ['was not sent from here', ({ session }) => session.dropResult('p1')],
      ['belongs to a chat that was left', ({ session }) => session.startNew()],
      ['came after a newer question', async ({ ai, session, settled }) => {
        ai.chat.send.mockImplementation(events(
          { type: 'messages', messages: [user, answer, { ...user, id: 'h2' }, reply] }, end(),
        ));
        session.send('hi');
        await settled();
      }],
    ])('does not go on when the transaction %s', async (_name, prepare) => {
      const context = await start();
      await prepare(context);
      context.session.followUp('p1');
      expect(context.ai.chat.followUp).not.toHaveBeenCalled();
    });

    /** Two results are recorded; the reply to the first one is held until `finish`. */
    const startTwo = async (...rest: (ChatEvent | Error)[]) => {
      const context = await start();
      let finish = (): void => undefined;
      const held = new Promise<void>(resolve => (finish = resolve));
      context.ai.chat.followUp.mockImplementationOnce(events({ ...run, runId: 'r2' } as ChatEvent, held, ...rest));
      context.session.expectResult('p2');
      context.session.followUp('p1');
      context.session.followUp('p2');
      await vi.waitFor(() => expect(context.session.getSnapshot().canStop).toBe(true));
      return { ...context, finish };
    };
    const repliedTo = (ai: ReturnType<typeof setup>['ai']): string[] =>
      (ai.chat.followUp.mock.calls as unknown as [unknown, { proposalId: string }][]).map(([, params]) => params.proposalId);

    it.each<[string, (ChatEvent | Error)[]]>([
      ['ended', [{ type: 'messages', messages: [user, answer, reply] }, end()]],
      ['was refused', [new AiServiceError('rate_limited', 'limit')]],
    ])('replies to a second result once the reply to the first one %s', async (_name, rest) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { ai, session, settled, finish } = await startTwo(...rest);
      expect(repliedTo(ai)).toEqual(['p1']);
      finish();
      await vi.waitFor(() => expect(repliedTo(ai)).toEqual(['p1', 'p2']));
      await settled();
      session.followUp('p2');
      expect(repliedTo(ai)).toEqual(['p1', 'p2']);
    });

    it.each<[string, (session: ChatSession) => unknown]>([
      ['the chat was left', session => session.startNew()],
      ['another chat was opened', session => session.open('t2')],
      ['the first reply was stopped', session => session.stop()],
      ['the chat was discarded', session => session.discard()],
    ])('drops a waiting result when %s', async (_name, leave) => {
      const { ai, session, settled, finish } = await startTwo(end({ status: 'interrupted' }));
      await leave(session);
      finish();
      await settled();
      await session.open('t1');
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(repliedTo(ai)).toEqual(['p1']);
    });

    it.each(['stop', 'discard'] as const)('drops a result that comes during a %s', async (action) => {
      const { ai, session, settled, finish } = await startTwo(end({ status: 'interrupted' }));
      session.expectResult('p3');
      let cancelled = (): void => undefined;
      ai.chat.cancel.mockImplementation(() => new Promise(resolve => (cancelled = (): void => resolve(undefined))));
      const leaving = session[action]();
      await vi.waitFor(() => expect(ai.chat.cancel).toHaveBeenCalled());
      session.followUp('p3');
      finish();
      await settled();
      cancelled();
      await leaving;
      expect(repliedTo(ai)).toEqual(['p1']);
      expect(session.getSnapshot().threadId).toBe(action === 'stop' ? 't1' : null);
    });

    it.each([
      ['asked a newer question', null],
      ['is being answered', { threadId: 't1', runId: 'r9' }],
    ])('does not go on when another window %s', async (_name, running) => {
      const { ai, session, settled } = await start();
      const elsewhere = [user, answer, { ...user, id: 'h2' }, reply];
      ai.chat.findActiveRun.mockResolvedValueOnce(running);
      ai.threads.getMessages.mockResolvedValue(elsewhere);
      session.followUp('p1');
      await settled();
      expect(ai.chat.followUp).not.toHaveBeenCalled();
      expect(session.getSnapshot()).toMatchObject({ messages: elsewhere, error: null });
    });

    it('does not go on when another window asks while the chat is read', async () => {
      const { ai, session, settled } = await start();
      ai.threads.getMessages.mockImplementationOnce(async () => {
        // Accepted, but not in the messages yet.
        ai.chat.findActiveRun.mockResolvedValueOnce({ threadId: 't1', runId: 'r9' });
        return [user, answer];
      });
      session.followUp('p1');
      await settled();
      expect(ai.chat.followUp).not.toHaveBeenCalled();
    });

    it('keeps a result that comes while its chat is read again', async () => {
      const { ai, session } = await start();
      const reading = session.open('t1', true);
      session.followUp('p1');
      expect(repliedTo(ai)).toEqual([]);
      await reading;
      await vi.waitFor(() => expect(repliedTo(ai)).toEqual(['p1']));
    });

    it('does not go on when the transaction comes during the answer to a newer question', async () => {
      const { ai, session, settled } = await start();
      let finish = (): void => undefined;
      ai.chat.send.mockImplementation(events(
        new Promise<void>(resolve => (finish = resolve)),
        { type: 'messages', messages: [user, answer, { ...user, id: 'h2' }, reply] }, end(),
      ));
      session.send('hi');
      session.followUp('p1');
      finish();
      await settled();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(ai.chat.followUp).not.toHaveBeenCalled();
    });

    it.each([new AiServiceError('rate_limited', 'limit'), lost()])('leaves the chat as it was after %s', async (error) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { ai, session, settled } = await start();
      ai.chat.followUp.mockImplementation(events(error));
      session.followUp('p1');
      await settled();
      expect(session.getSnapshot()).toMatchObject({ messages: [user, answer], error: null, unsentText: null });
      expect(ai.chat.followUp).toHaveBeenCalledTimes(1);
    });
  });

  it('takes one message at a time', async () => {
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, new Promise(() => undefined)));
    expect(session.send('one')).toBe(true);
    expect(session.send('two')).toBe(false);
    expect(ai.chat.send).toHaveBeenCalledTimes(1);
  });

  describe('secrets in a message', () => {
    const phrase = `${'abandon '.repeat(11)}about`;
    const hash = 'ab'.repeat(32);

    it.each([
      ['typed', { typed: true }],
      ['composed by the wallet', {}],
      ['answered by a card', { fromCard: true }],
      ['offered back as something else', { offerBack: 'gno.land/r/demo/foo' }],
      ['confirmed', { typed: true, confirmed: true }],
    ])('never sends a seed phrase that is %s', async (_, options) => {
      const { ai, session, onChanged } = setup();
      const before = session.getSnapshot();
      expect(session.send(`restore ${phrase}`, options)).toBe(false);
      expect(session.getSnapshot()).toBe(before);
      expect(ai.chat.send).not.toHaveBeenCalled();
      expect(onChanged).not.toHaveBeenCalled();
      await expect(aiLastChatStore.getThread(key)).resolves.toBeNull();
    });

    it.each([
      ['typed', hash, { typed: true }],
      ['typed for a card', `Use ${hash}`, { offerBack: hash }],
    ])('holds back 64 hex characters that are %s', (_, text, options) => {
      const { ai, session } = setup();
      expect(session.send(text, options)).toBe(false);
      expect(session.getSnapshot()).toMatchObject({ messages: [], status: 'idle', unsentText: null });
      expect(ai.chat.send).not.toHaveBeenCalled();
    });

    it.each([
      ['confirmed by the user', { typed: true, confirmed: true }],
      ['confirmed for a card', { offerBack: hash, confirmed: true }],
      ['composed by the wallet', {}],
      ['answered by a card', { fromCard: true }],
      ['quoted beside what the user typed for a card', { offerBack: 'gno.land/r/demo/foo' }],
    ])('sends 64 hex characters that are %s', async (_, options) => {
      const { ai, session, settled } = setup();
      expect(session.send(`Why did it fail? ${hash}`, options)).toBe(true);
      await settled();
      expect(ai.chat.send).toHaveBeenCalledTimes(1);
    });

    it('sends ordinary words and addresses', async () => {
      const { ai, session, settled } = setup();
      expect(session.send(`Send 1 GNOT to g1${'q'.repeat(38)}, not to my wallet`, { typed: true })).toBe(true);
      await settled();
      expect(ai.chat.send).toHaveBeenCalledTimes(1);
    });
  });

  it('offers the text again when the service refused it', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(new AiServiceError('rate_limited', 'limit')));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [], unsentText: 'hi', error: { kind: 'rate_limited' } });
  });

  describe('the saved address of a typed request', () => {
    const line = `\n\nRecipient: jin (g1${'q'.repeat(38)})`;
    const withNames = (addRecipient: (text: string) => Promise<string>) => {
      const { ai } = setup();
      const session = new ChatSession({ ai, identity, lastChats: aiLastChatStore, addRecipient });
      return { ai, session, idle: () => vi.waitFor(() => expect(session.getSnapshot().status).toBe('idle')) };
    };

    it('is sent, but not offered again when the service refused it', async () => {
      const { ai, session, idle } = withNames(async text => text + line);
      ai.chat.send.mockImplementation(events(new AiServiceError('rate_limited', 'limit')));
      session.send('pay jin', { typed: true });
      expect(session.getSnapshot().status).toBe('answering');
      await idle();
      expect(ai.chat.send).toHaveBeenCalledWith(
        identity, expect.objectContaining({ text: `pay jin${line}`, title: 'pay jin' }), expect.anything(),
      );
      expect(session.getSnapshot()).toMatchObject({ messages: [], unsentText: 'pay jin' });
    });

    it('is not looked up in what the user did not type', async () => {
      const addRecipient = vi.fn(async (text: string) => text + line);
      const { ai, session, idle } = withNames(addRecipient);
      session.send('pay jin');
      await idle();
      expect(addRecipient).not.toHaveBeenCalled();
      expect(ai.chat.send).toHaveBeenCalledWith(identity, expect.objectContaining({ text: 'pay jin' }), expect.anything());
    });

    it('is left out when it cannot be read', async () => {
      const { ai, session, idle } = withNames(() => Promise.reject(new Error('locked')));
      session.send('pay jin', { typed: true });
      await idle();
      expect(ai.chat.send).toHaveBeenCalledWith(identity, expect.objectContaining({ text: 'pay jin' }), expect.anything());
    });

    it('sends nothing once the chat was left meanwhile, and gives the text back', async () => {
      let found = (_: string): void => undefined;
      const { ai, session } = withNames(() => new Promise(resolve => (found = resolve)));
      session.send('pay jin', { typed: true });
      session.startNew();
      found(`pay jin${line}`);
      await new Promise(resolve => setTimeout(resolve, 5));
      expect(ai.chat.send).not.toHaveBeenCalled();
      expect(session.getSnapshot()).toMatchObject({ messages: [], status: 'idle', unsentText: 'pay jin' });
    });

    describe('when another chat is open by the time it is found', () => {
      /** Types in the given chat, opens t2 during the lookup and lets that end. */
      const leaveDuringLookup = async (from: string | null) => {
        let found = (_: string): void => undefined;
        const context = withNames(() => new Promise(resolve => (found = resolve)));
        const { ai, session } = context;
        if (from) await session.open(from);
        session.send('pay jin', { typed: true });
        await session.open('t2');
        found(`pay jin${line}`);
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(ai.chat.send).not.toHaveBeenCalled();
        expect(session.getSnapshot()).toMatchObject({ threadId: 't2', unsentText: null });
        return context;
      };

      it('gives the text back in its own chat, once', async () => {
        const { session } = await leaveDuringLookup('t1');
        session.startNew();
        expect(session.getSnapshot().unsentText).toBeNull();
        await session.open('t1');
        expect(session.getSnapshot()).toMatchObject({ threadId: 't1', status: 'idle', unsentText: 'pay jin' });
        session.clearUnsentText();
        await session.open('t2');
        await session.open('t1');
        expect(session.getSnapshot().unsentText).toBeNull();
      });

      it('gives the text of a new chat back in the next new one', async () => {
        const { session } = await leaveDuringLookup(null);
        await session.open('t1');
        expect(session.getSnapshot().unsentText).toBeNull();
        session.startNew();
        expect(session.getSnapshot()).toMatchObject({ threadId: null, unsentText: 'pay jin' });
      });

      it('keeps the text while no input takes it', async () => {
        const { session, idle } = await leaveDuringLookup(null);
        session.startNew();
        session.send('something else');
        expect(session.getSnapshot().unsentText).toBeNull();
        await idle();
        session.startNew();
        expect(session.getSnapshot().unsentText).toBe('pay jin');
        await session.open('t1');
        expect(session.getSnapshot().unsentText).toBeNull();
        session.startNew();
        expect(session.getSnapshot().unsentText).toBe('pay jin');
      });

      it('leaves the text for later when the input of the new chat holds some', async () => {
        const { session } = await leaveDuringLookup(null);
        session.startNew({ keepsInput: true });
        expect(session.getSnapshot().unsentText).toBeNull();
        session.startNew();
        expect(session.getSnapshot().unsentText).toBe('pay jin');
      });

      it.each([
        ['another chat is open', false],
        ['it is open and no input took the text', true],
      ])('drops the text with its chat, deleted while %s', async (_name, reopened) => {
        const { session } = await leaveDuringLookup('t1');
        if (reopened) await session.open('t1');
        session.remove('t1');
        expect(session.getSnapshot().unsentText).toBeNull();
        await session.open('t1');
        expect(session.getSnapshot().unsentText).toBeNull();
      });
    });
  });

  it.each([
    ['only another message', [{ ...user, id: 'h0', text: 'before' }]],
    ['nothing', []],
  ])('does not offer the text of a lost response for a resend: the chat has %s', async (_name, reloaded) => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.threads.getMessages.mockResolvedValue(reloaded as ChatMessage[]);
    session.send('hi');
    await settled();

    // The request may still be on its way: the message stays on screen, marked as unchecked.
    expect(session.getSnapshot()).toMatchObject({
      messages: [...reloaded, { kind: 'user', text: 'hi' }],
      unsentText: null,
      maybeSent: true,
      error: { kind: 'network' },
    });

    // Reading the chat again without the message does not show that it was refused either.
    await session.open('t1', true);
    expect(session.getSnapshot()).toMatchObject({
      messages: [...reloaded, { kind: 'user', text: 'hi' }],
      unsentText: null,
      maybeSent: true,
      error: { kind: 'network' },
    });

    // It arrived late.
    ai.threads.getMessages.mockResolvedValue([user]);
    await session.open('t1', true);
    expect(session.getSnapshot()).toMatchObject({ messages: [user], unsentText: null, maybeSent: false, error: null });
    expect(ai.chat.send).toHaveBeenCalledTimes(1);
  });

  it('takes a lost message as sent once the chat holds it', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [user, answer], unsentText: null, maybeSent: false, error: null });
  });

  it('watches a run that a lost request started late', async () => {
    vi.useFakeTimers();
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.threads.getMessages.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    session.send('hi');
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', maybeSent: true });

    // The message is not in the chat yet, but its run exists by now.
    ai.chat.findActiveRun.mockResolvedValueOnce(active);
    const reloaded = session.open('t1', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', unsentText: null });
    await vi.advanceTimersByTimeAsync(3_000);
    await reloaded;
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', messages: [user, answer], unsentText: null });
    expect(ai.chat.send).toHaveBeenCalledTimes(1);
  });

  it('keeps a lost message on screen when the chat cannot be read again', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.chat.findActiveRun.mockRejectedValueOnce(lost());
    session.send('hi');
    await settled();
    ai.threads.getMessages.mockRejectedValueOnce(lost()).mockResolvedValue([]);
    const unchecked = { messages: [{ kind: 'user', text: 'hi' }], unsentText: null, maybeSent: true, error: { kind: 'network' } };

    await session.open('t1', true);
    expect(session.getSnapshot()).toMatchObject(unchecked);
    await session.open('t1', true);
    expect(session.getSnapshot()).toMatchObject(unchecked);
  });

  it('gives each unchecked message its own place', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.threads.getMessages.mockResolvedValue([]);
    session.send('one');
    await settled();
    session.send('two');
    await settled();
    expect(session.getSnapshot().messages).toMatchObject([{ kind: 'user', text: 'two' }]);
  });

  it('does not offer the text again while the service is still answering it', async () => {
    vi.useFakeTimers();
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, new AiServiceError('network', 'lost', { runMayExist: true })));
    ai.chat.findActiveRun.mockResolvedValueOnce(active);
    session.send('hi');
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', unsentText: null });
    expect(session.send('hi')).toBe(false);
    // The chat is only read once the run is over.
    expect(ai.threads.getMessages).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', messages: [user, answer], unsentText: null, error: null });
  });

  it('says the message may have been sent when that cannot be checked', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, new AiServiceError('network', 'lost', { runMayExist: true })));
    ai.chat.findActiveRun.mockRejectedValue(new AiServiceError('network', 'lost'));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ maybeSent: true, unsentText: null, error: { kind: 'network' } });
  });

  it('resumes each of two unfinished chats', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    await aiLastChatStore.setRun(key, 't2', 'r2');
    ai.chat.resume.mockImplementation(events(new Promise(() => undefined)));
    session.open('t1').catch(() => undefined);
    await vi.waitFor(() => expect(ai.chat.resume).toHaveBeenCalledWith(identity, { threadId: 't1', runId: 'r1' }, expect.anything()));
    session.open('t2').catch(() => undefined);
    await vi.waitFor(() => expect(ai.chat.resume).toHaveBeenCalledWith(identity, { threadId: 't2', runId: 'r2' }, expect.anything()));
    expect(await aiLastChatStore.getRun(key, 't1')).toBe('r1');
  });

  it('waits for an answer whose run id was never stored', async () => {
    vi.useFakeTimers();
    const { ai, session } = setup();
    ai.chat.findActiveRun.mockResolvedValueOnce(active);
    ai.threads.getMessages.mockResolvedValueOnce([user]);
    const opened = session.open('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', canStop: true, messages: [user] });
    expect(await aiLastChatStore.getRun(key, 't1')).toBe('r1');
    await vi.advanceTimersByTimeAsync(3_000);
    await opened;
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', messages: [user, answer], incomplete: false });
  });

  describe('a chat with a proposal, when it is opened', () => {
    const proposal: ChatMessage = { kind: 'proposal', id: 'p1', proposal: { status: 'invalid', reason: 'malformed' } };
    const reply: ChatMessage = { kind: 'assistant', id: 'a2', text: 'Sent' };

    it('waits for the reply to its transaction whose run id was never stored', async () => {
      vi.useFakeTimers();
      const { ai, session } = setup();
      ai.chat.findActiveRun.mockResolvedValueOnce({ threadId: 't1', runId: 'r2' });
      ai.threads.getMessages
        .mockResolvedValueOnce([user, proposal, answer])
        .mockResolvedValueOnce([user, proposal, answer, reply]);
      const opened = session.open('t1');
      await vi.advanceTimersByTimeAsync(0);
      expect(session.getSnapshot()).toMatchObject({ status: 'answering', canStop: true });
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
      await vi.advanceTimersByTimeAsync(3_000);
      await opened;
      expect(session.getSnapshot()).toMatchObject({
        status: 'idle', messages: [user, proposal, answer, reply], incomplete: false, error: null,
      });
      expect(await aiLastChatStore.getRun(key, 't1')).toBeNull();
    });

    it('shows a reply that ended between reading the chat and looking for its run', async () => {
      const { ai, session } = setup();
      ai.threads.getMessages
        .mockResolvedValueOnce([user, proposal, answer])
        .mockResolvedValueOnce([user, proposal, answer, reply]);
      await session.open('t1');
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', messages: [user, proposal, answer, reply] });
    });

    it('stays readable when no run could be looked for', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { ai, session } = setup();
      ai.threads.getMessages.mockResolvedValue([user, proposal, answer]);
      ai.chat.findActiveRun.mockRejectedValue(new AiServiceError('network', 'offline'));
      await session.open('t1');
      expect(session.getSnapshot()).toMatchObject({
        status: 'idle', messages: [user, proposal, answer], incomplete: false, error: null,
      });
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('says so when a run it saw can no longer be watched', async () => {
      vi.useFakeTimers();
      const { ai, session } = setup();
      ai.threads.getMessages.mockResolvedValue([user, proposal, answer]);
      ai.chat.findActiveRun
        .mockResolvedValueOnce({ threadId: 't1', runId: 'r2' })
        .mockRejectedValueOnce(new AiServiceError('network', 'offline'));
      const opened = session.open('t1');
      await vi.advanceTimersByTimeAsync(3_000);
      await opened;
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', error: { kind: 'network' } });
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
    });
  });

  describe('a newer run stored by another window', () => {
    const storeNewer = (): Promise<void> => aiLastChatStore.setRun(key, 't1', 'r2');
    /** Writes to the store follow the change of the chat. */
    const written = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 5));

    it('is kept by a late cancellation of the run before it', async () => {
      const { ai, session } = setup();
      let cancelled = (): void => undefined;
      ai.chat.cancel.mockImplementation(() => new Promise(resolve => (cancelled = (): void => resolve(undefined))));
      ai.chat.send.mockImplementation(events(thread, run, new Promise(() => undefined)));
      session.send('hi');
      await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
      const discarded = session.discard();
      await vi.waitFor(() => expect(ai.chat.cancel).toHaveBeenCalledWith(identity, active));
      await storeNewer();
      cancelled();
      await discarded;
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
    });

    it('is kept at the end of the run before it', async () => {
      const { ai, session, settled } = setup();
      let finish = (): void => undefined;
      ai.chat.send.mockImplementation(events(thread, run, new Promise<void>(resolve => (finish = resolve)), end()));
      session.send('hi');
      await vi.waitFor(async () => expect(await aiLastChatStore.getRun(key, 't1')).toBe('r1'));
      await storeNewer();
      finish();
      await settled();
      await written();
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
    });

    it('is kept when the resumed run is gone', async () => {
      const { ai, session } = setup();
      await aiLastChatStore.setRun(key, 't1', 'r1');
      let refuse = (): void => undefined;
      const waiting = new Promise<void>(resolve => (refuse = resolve));
      ai.chat.resume.mockImplementation(events(waiting, new AiServiceError('not_found', 'gone')));
      const opened = session.open('t1');
      await vi.waitFor(() => expect(ai.chat.resume).toHaveBeenCalled());
      await storeNewer();
      refuse();
      await opened;
      await written();
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
    });

    it('is kept when the watched run is over', async () => {
      const { ai, session } = setup();
      await aiLastChatStore.setRun(key, 't1', 'r1');
      ai.chat.resume.mockImplementation(events(lost()));
      ai.chat.findActiveRun.mockImplementationOnce(async () => {
        await storeNewer();
        return null;
      });
      await session.open('t1');
      await written();
      expect(await aiLastChatStore.getRun(key, 't1')).toBe('r2');
    });
  });

  it('still waits for the text of an answer that only has a card so far', async () => {
    const { ai, session } = setup();
    const card: ChatMessage = { kind: 'card', id: 'c1', card: { kind: 'realms', items: [], notFound: ['gno.land/r/x'] } };
    ai.threads.getMessages.mockResolvedValue([user, card]);
    await session.open('t1');
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', incomplete: true });
  });

  it('reloads the chat when part of the answer is missing', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, end({ status: 'error', needsReload: true })));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [user, answer], incomplete: true });
  });

  it('resumes an unfinished run without sending again', async () => {
    const { ai, session, settled } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    ai.chat.resume.mockImplementation(events(messages, end()));
    await session.open('t1');
    await settled();
    expect(ai.chat.resume).toHaveBeenCalledWith(identity, { threadId: 't1', runId: 'r1' }, expect.anything());
    expect(ai.chat.send).not.toHaveBeenCalled();
  });

  it('shows the messages when the stored run is gone', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    ai.chat.resume.mockImplementation(events(new AiServiceError('not_found', 'gone')));
    await session.open('t1');
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', error: null, messages: [user, answer] });
    await vi.waitFor(async () => {
      expect(await aiLastChatStore.getThread(key)).toBe('t1');
      expect(await aiLastChatStore.getRun(key, 't1')).toBeNull();
    });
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

  it('cancels the stored run of a chat discarded while it loads', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    ai.threads.getMessages.mockImplementation(() => new Promise(() => undefined));
    session.open('t1').catch(() => undefined);
    const discarded = session.discard();
    // Not let go before the cancellation is confirmed.
    expect(session.getSnapshot().threadId).toBe('t1');
    await discarded;
    expect(session.getSnapshot()).toMatchObject({ threadId: null, status: 'idle' });
    expect(ai.chat.cancel).toHaveBeenCalledWith(identity, { threadId: 't1', runId: 'r1' });
    expect(await aiLastChatStore.getRun(key, 't1')).toBeNull();
  });

  it('keeps the run of a discarded chat when it could not be cancelled', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    ai.threads.getMessages.mockImplementation(() => new Promise(() => undefined));
    ai.chat.cancel.mockRejectedValue(new AiServiceError('network', 'lost'));
    session.open('t1').catch(() => undefined);
    await expect(session.discard()).rejects.toMatchObject({ kind: 'network' });
    expect(session.getSnapshot().threadId).toBe('t1');
    expect(await aiLastChatStore.getRun(key, 't1')).toBe('r1');
  });

  it('leaves a chat opened while the discarded one is still being cancelled', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, new Promise(() => undefined)));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
    const discarded = session.discard();
    session.open('t2').catch(() => undefined);
    await discarded;
    await settled();
    expect(session.getSnapshot()).toMatchObject({ threadId: 't2', messages: [user, answer] });
  });

  describe('while an answer streams', () => {
    const streamed = (text: string): ChatEvent =>
      ({ type: 'messages', messages: [user, { kind: 'assistant', id: 'a1', text }] });
    const burst = (length: number): ChatEvent[] =>
      Array.from({ length }, (_, index) => streamed(`text ${index}`));
    const shown = (session: ChatSession): { texts: string[] } => {
      const seen = { texts: [] as string[] };
      session.subscribe(() => {
        const [last] = session.getSnapshot().messages.slice(-1);
        if (last?.kind === 'assistant') seen.texts.push(last.text);
      });
      return seen;
    };
    const pause = new Promise<void>(() => undefined);

    it('tells the screen far less often than text arrives, and still shows the last text', async () => {
      const { ai, session } = setup();
      const seen = shown(session);
      ai.chat.send.mockImplementation(events(thread, run, ...burst(400), pause));
      session.send('hi');
      await vi.waitFor(() => expect(seen.texts.slice(-1)).toEqual(['text 399']));
      expect(seen.texts.length).toBeLessThan(10);
    });

    it('tells the screen nothing once it was disposed', async () => {
      const { ai, session } = setup();
      const seen = shown(session);
      ai.chat.send.mockImplementation(events(thread, run, ...burst(3), pause));
      session.send('hi');
      await vi.waitFor(() => expect(session.getSnapshot().messages.slice(-1)).toMatchObject([{ text: 'text 2' }]));
      const count = seen.texts.length;
      session.dispose();
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(seen.texts).toHaveLength(count);
    });

    it('does not record a failure of the screen as a failed answer', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { ai, session, settled } = setup();
      let failed = false;
      const seen: string[] = [];
      session.subscribe(() => {
        if (session.getSnapshot().messages.some(({ kind }) => kind === 'assistant') && !failed) {
          failed = true;
          throw new Error('Maximum update depth exceeded');
        }
        seen.push(session.getSnapshot().status);
      });
      ai.chat.send.mockImplementation(events(thread, run, messages, end()));
      session.send('hi');
      await settled();
      expect(failed).toBe(true);
      expect(session.getSnapshot()).toMatchObject({ error: null, messages: [user, answer] });
      expect(seen.slice(-1)).toEqual(['idle']);
      warn.mockRestore();
    });
  });

  it('marks only the answers of the running run as unfinished', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, messages, end()));
    session.send('hi');
    await settled();
    expect(session.getSnapshot().unfinished).toEqual([]);

    const next: ChatMessage = { kind: 'assistant', id: 'a2', text: 'So 5' };
    let finish = (): void => undefined;
    ai.chat.send.mockImplementation(events(
      run,
      { type: 'messages', messages: [user, answer, { ...user, id: 'h2' }, next] },
      new Promise<void>(resolve => (finish = resolve)),
      end({ status: 'interrupted' }),
    ));
    session.send('more');
    // The answer before it was shown already, so it is not hidden again.
    await vi.waitFor(() => expect(session.getSnapshot().unfinished).toEqual(['a2']));
    finish();
    await settled();
    expect(session.getSnapshot()).toMatchObject({ unfinished: [], incomplete: true });
  });

  it('spaces out a changing restated request with the steps, and shows the last one', async () => {
    const { ai, session } = setup();
    const progress = (understood: string): ChatEvent =>
      ({ type: 'progress', steps: [{ id: 'a', title: 'A', status: 'active' }], understood });
    ai.chat.send.mockImplementation(events(
      thread, run, progress('send'), progress('send 1'), progress('send 1 GNOT'), new Promise(() => undefined),
    ));
    const seen: (string | null)[] = [];
    session.subscribe(() => seen.push(session.getSnapshot().understood));
    session.send('hi');

    await vi.waitFor(() => expect(seen.slice(-1)).toEqual(['send 1 GNOT']));
    expect(seen).not.toContain('send 1');
  });

  it('replaces the steps of a run and drops them however it ends', async () => {
    const { ai, session, settled } = setup();
    const seen: unknown[] = [];
    session.subscribe(() => seen.push(session.getSnapshot().progress[0]?.status));
    const step = (status: 'active' | 'done'): ChatEvent => ({ type: 'progress', steps: [{ id: 'a', title: 'A', status }] });
    // Steps reach the screen at intervals, so each one is given the time to.
    const later = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 120));
    ai.chat.send.mockImplementation(async function* () {
      yield* events(thread, run, step('active'), later(), step('done'), later())();
      yield* events({ type: 'reconnecting', attempt: 1 }, step('active'), later())();
      yield* events(new AiServiceError('rejected', 'x'))();
    });
    session.send('hi');
    await settled();
    expect(seen.filter((status, index) => status !== seen[index - 1]))
      .toEqual(['active', 'done', undefined, 'active', undefined]);
  });

  it('offers the text again when the chat was deleted during its answer', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, new AiServiceError('not_found', 'gone', { runMayExist: true })));
    ai.threads.getMessages.mockRejectedValue(new AiServiceError('not_found', 'gone'));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({
      messages: [], unsentText: 'hi', maybeSent: false, error: { kind: 'not_found' },
    });
  });

  it('offers a lost message again when the chat turns out to be deleted on reload', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.chat.findActiveRun.mockRejectedValueOnce(lost());
    session.send('hi');
    await settled();

    ai.threads.getMessages.mockRejectedValue(new AiServiceError('not_found', 'gone'));
    await session.open('t1', true);
    expect(session.getSnapshot()).toMatchObject({ unsentText: 'hi', error: { kind: 'not_found' } });
  });

  it('forgets a chat that was deleted before a follow-up and offers the text again', async () => {
    const { ai, session, settled } = setup();
    await session.open('t1');
    ai.chat.send.mockImplementation(events(new AiServiceError('not_found', 'gone')));
    session.send('more');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ messages: [user, answer], unsentText: 'more', error: { kind: 'not_found' } });
    await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBeNull());
  });

  it.each<[string, 'unavailable' | 'not_found', string]>([
    ['refused', 'unavailable', '5'],
    ['of a deleted chat', 'not_found', 'Send GNOT\n\nAmount: 5'],
  ])('offers back for an answer %s what fits where it goes', async (_name, kind, unsentText) => {
    const { ai, session, settled } = setup();
    await session.open('t1');
    ai.chat.send.mockImplementation(events(new AiServiceError(kind, 'no')));
    session.send('Send GNOT\n\nAmount: 5', { offerBack: '5' });
    await settled();
    expect(session.getSnapshot().unsentText).toBe(unsentText);
  });

  it('offers the text of a chat that is gone in a new one when no input took it', async () => {
    const { ai, session, settled } = setup();
    await session.open('t1');
    ai.chat.send.mockImplementation(events(new AiServiceError('not_found', 'gone')));
    session.send('more');
    await settled();
    await session.open('t2');
    expect(session.getSnapshot().unsentText).toBeNull();
    session.startNew();
    expect(session.getSnapshot().unsentText).toBe('more');
  });

  it('keeps a chat that was left while a refused message was looked into', async () => {
    const { ai, session, settled } = setup();
    await session.open('t1');
    let refuse = (): void => undefined;
    const waiting = new Promise<void>(resolve => (refuse = resolve));
    ai.chat.send.mockImplementation(events(waiting, new AiServiceError('not_found', 'gone')));
    session.send('more');
    await session.open('t2');
    refuse();
    await settled();
    expect(session.getSnapshot()).toMatchObject({ threadId: 't2', unsentText: null, error: null });
    await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBe('t2'));
  });

  it('reads the chat again when the answer finished before the run was looked for', async () => {
    const { ai, session } = setup();
    ai.threads.getMessages.mockResolvedValueOnce([user]);
    await session.open('t1');
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', messages: [user, answer], incomplete: false });
  });

  it('cancels a run whose id it never received', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, lost()));
    ai.chat.findActiveRun.mockRejectedValueOnce(lost());
    ai.threads.getMessages.mockResolvedValue([user]);
    session.send('hi');
    await settled();

    ai.chat.findActiveRun.mockRejectedValueOnce(lost());
    await expect(session.discard()).rejects.toMatchObject({ kind: 'network' });
    expect(session.getSnapshot().threadId).toBe('t1');

    ai.chat.findActiveRun.mockResolvedValueOnce(active);
    await session.discard();
    expect(ai.chat.cancel).toHaveBeenCalledWith(identity, active);
    expect(session.getSnapshot().threadId).toBeNull();
  });

  it('keeps a chat whose message has not started a run yet', async () => {
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, new Promise(() => undefined)));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().threadId).toBe('t1'));
    await expect(session.discard()).rejects.toMatchObject({ kind: 'unavailable' });
    expect(session.getSnapshot()).toMatchObject({ threadId: 't1', status: 'answering' });
  });

  it('keeps Stop for a lost stream, and takes it away once it was used', async () => {
    vi.useFakeTimers();
    const { ai, session } = setup();
    ai.chat.send.mockImplementation(events(thread, run, lost()));
    ai.chat.findActiveRun.mockResolvedValueOnce(active).mockResolvedValueOnce(active);
    session.send('hi');
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', canStop: true });
    await session.stop();
    expect(ai.chat.cancel).toHaveBeenCalledWith(identity, active);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot()).toMatchObject({ status: 'answering', canStop: false });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(session.getSnapshot().status).toBe('idle');
  });

  it('does not offer the text of a confirmed run again', async () => {
    const { ai, session, settled } = setup();
    ai.chat.send.mockImplementation(events(thread, run, new Error('sign in again')));
    session.send('hi');
    await settled();
    expect(session.getSnapshot()).toMatchObject({ unsentText: null, messages: [{ kind: 'user', text: 'hi' }] });
    expect(await aiLastChatStore.getRun(key, 't1')).toBe('r1');
  });

  it('watches the run when resuming its stream fails', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setRun(key, 't1', 'r1');
    ai.chat.resume.mockImplementation(events(lost()));
    await session.open('t1');
    expect(ai.chat.findActiveRun).toHaveBeenCalled();
    expect(session.getSnapshot()).toMatchObject({ status: 'idle', error: null, messages: [user, answer] });
  });

  it('keeps a dismissed chat that was opened again while it was being cancelled', async () => {
    const { ai, session } = setup();
    let cancelled = (): void => undefined;
    ai.chat.cancel.mockImplementation(() => new Promise<undefined>(resolve => (cancelled = () => resolve(undefined))));
    ai.chat.send.mockImplementation(events(thread, run, new Promise(() => undefined)));
    session.send('hi');
    await vi.waitFor(() => expect(session.getSnapshot().canStop).toBe(true));
    const discarded = session.discard();
    await vi.waitFor(() => expect(ai.chat.cancel).toHaveBeenCalled());
    await session.open('t1');
    cancelled();
    await discarded;
    expect(session.getSnapshot().threadId).toBe('t1');
  });

  describe('a chat that is gone', () => {
    const unlink = { type: 'ADENA_AI_ACTIVITY_UNLINK', chainId: 'onyx-1', owner: 'g1owner', threadId: 't1' };

    it('unlinks the records of this device when it is deleted', async () => {
      const { session } = setup();
      const sendMessage = vi.spyOn(chrome.runtime, 'sendMessage');
      await aiLastChatStore.setThread(key, 't1');
      session.remove('t1');
      await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBeNull());
      expect(sendMessage.mock.calls).toEqual([[unlink]]);
    });

    it('unlinks them when it was deleted elsewhere', async () => {
      const { ai, session } = setup();
      const sendMessage = vi.spyOn(chrome.runtime, 'sendMessage');
      ai.threads.getMessages.mockRejectedValue(new AiServiceError('not_found', 'gone'));
      await session.open('t1');
      await vi.waitFor(() => expect(sendMessage.mock.calls).toEqual([[unlink]]));
    });

    it('keeps them when the chat could not be read', async () => {
      const { ai, session } = setup();
      const sendMessage = vi.spyOn(chrome.runtime, 'sendMessage');
      ai.threads.getMessages.mockRejectedValue(new AiServiceError('network', 'offline'));
      await session.open('t1');
      expect(sendMessage).not.toHaveBeenCalled();
    });

    it.each<[string, unknown, string[]]>([
      ['until the background unlinked it', { unlinked: false }, [`ADENA_AI_GONE:${key}:t1`]],
      ['no longer once it did', { unlinked: true }, []],
    ])('keeps the unlink pending %s', async (_name, reply, pending) => {
      const { session } = setup();
      vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(async () => reply);
      await aiLastChatStore.setThread(key, 't1');
      session.remove('t1');
      await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBeNull());
      expect(Object.keys(await chrome.storage.local.get(null)).filter(name => name.startsWith('ADENA_AI_GONE:')))
        .toEqual(pending);
    });

    it('is forgotten even when the background does not answer', async () => {
      const { session } = setup();
      vi.spyOn(chrome.runtime, 'sendMessage').mockRejectedValue(new Error('no receiver'));
      await aiLastChatStore.setThread(key, 't1');
      session.remove('t1');
      await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBeNull());
    });

    it('no longer waits for a result of the deleted chat', async () => {
      const { session } = setup();
      await session.open('t1');
      session.expectResult('p1');
      expect(session.getSnapshot().awaited).toEqual(['p1']);
      session.remove('t1');
      expect(session.getSnapshot().awaited).toEqual([]);
      expect(session.expectsResult('p1')).toBe(false);
    });

    it('still waits for a result of another chat', async () => {
      const { session } = setup();
      await session.open('t1');
      session.expectResult('p1');
      session.remove('t2');
      expect(session.getSnapshot().awaited).toEqual(['p1']);
    });
  });

  it('forgets a chat that no longer exists', async () => {
    const { ai, session } = setup();
    await aiLastChatStore.setThread(key, 't1');
    ai.threads.getMessages.mockRejectedValue(new AiServiceError('not_found', 'gone'));
    await session.open('t1');
    expect(session.getSnapshot().error).toMatchObject({ kind: 'not_found' });
    await vi.waitFor(async () => expect(await aiLastChatStore.getThread(key)).toBeNull());
  });
});
