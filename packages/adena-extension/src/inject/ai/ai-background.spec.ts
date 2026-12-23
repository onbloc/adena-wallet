import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, deviceActivitySource } from '@common/ai/ai-activity';
import { AI_ACTIVITY_REPORTED, AI_TRANSACTION_REQUEST, AI_TRANSACTION_SUBMIT } from '@common/ai/ai-transaction-messages';
import { installFakeChrome, removeFakeChrome, TEST_ORIGIN } from '@common/ai/testing/fake-chrome';
import { MemoryProvider } from '@common/provider/memory/memory-provider';

const OWNER = `g1${'q'.repeat(38)}`;
const HASH = 'ab'.repeat(32);

const core = {
  account: { id: 'a1', type: 'HD_WALLET', getAddress: async (): Promise<string> => OWNER },
  getCurrentAccountId: async (): Promise<string> => 'a1',
  getInMemoryKey: async (): Promise<null> => null,
  isLockedBy: async (): Promise<boolean> => false,
  getCurrentAccount: async (): Promise<unknown> => core.account,
  getCurrentNetwork: async () => ({ chainId: 'onyx-1', rpcUrl: 'https://rpc', addressPrefix: 'g' }),
};
vi.mock('@inject/message/methods/core', () => ({
  InjectCore: vi.fn(function InjectCore(): typeof core {
    return core;
  }),
}));
vi.mock('./lookup-transaction', () => ({ lookupTransaction: vi.fn(async () => 'confirmed') }));

const request: TransactionRequest = {
  proposalId: 'p1',
  chainId: 'onyx-1',
  owner: OWNER,
  expiresAt: Date.now() + 600_000,
  messages: [{ type: '/bank.MsgSend', value: { from_address: OWNER, to_address: OWNER, amount: '5ugnot' } }],
};

type Listener = (...args: never[]) => unknown;
const createEvent = () => {
  const listeners = new Set<Listener>();
  return {
    addListener: (listener: Listener): void => void listeners.add(listener),
    removeListener: (listener: Listener): void => void listeners.delete(listener),
    emit: (...args: unknown[]): void => [...listeners].forEach(listener => listener(...args as never[])),
    clear: (): void => listeners.clear(),
  };
};

describe('AI approvals in the background', () => {
  let windows: chrome.windows.Window[];
  let areas: ReturnType<typeof installFakeChrome>;
  const onMessage = createEvent();
  const onRemoved = createEvent();
  const onUpdated = createEvent();

  const closeWindow = async (id: number): Promise<void> => {
    if (!windows.some(window => window.id === id)) return;
    windows = windows.filter(window => window.id !== id);
    onRemoved.emit(id);
  };

  // A worker keeps nothing in memory from the one before it.
  const startWorker = async () => {
    [onMessage, onRemoved, onUpdated].forEach(event => event.clear());
    vi.resetModules();
    const { initAiBackground, isAiBackgroundMessage } = await import('./ai-background');
    const common = await import('@inject/message/methods/common');
    const { takeApprovalSlot } = await import('@inject/message/approval-slot');
    const background = initAiBackground(new MemoryProvider(), 'https://ai.example');
    const send = (message: Record<string, unknown>, sender: object = page()): Promise<unknown> =>
      new Promise((resolve) => {
        // Every open approval hears every message of the extension.
        onMessage.emit(message, sender);
        if (isAiBackgroundMessage(message)) {
          background.handleMessage(message, sender as chrome.runtime.MessageSender, resolve);
          return;
        }
        background.handleAnswer(message, sender as chrome.runtime.MessageSender);
        resolve(undefined);
      });
    return { send, common, takeApprovalSlot };
  };

  const page = (windowId?: number): object => ({
    id: 'adena',
    url: `${TEST_ORIGIN}/popup.html#/x`,
    ...(windowId === undefined ? {} : { tab: { windowId } }),
  });
  const open = { type: AI_TRANSACTION_REQUEST, request, signer: OWNER };
  const activity = async (): Promise<AiActivity | undefined> =>
    (await deviceActivitySource.list({ chainId: 'onyx-1', owner: OWNER }))[0];
  const stateBecomes = (state: string): Promise<void> =>
    vi.waitFor(async () => expect((await activity())?.state).toBe(state));
  const requestKey = (): string => /key=([^&]+)/.exec(windows[0].tabs?.[0].url ?? '')?.[1] ?? '';

  // The first load of the modules can take longer than one test may.
  beforeAll(async () => {
    installFakeChrome();
    await import('./ai-background');
    removeFakeChrome();
  }, 60_000);

  beforeEach(() => {
    areas = installFakeChrome();
    areas.local.set('ADENA_LABS_AI_ENABLED', true);
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
    windows = [];
    let nextId = 10;
    Object.assign(chrome.runtime, { id: 'adena', onMessage });
    Object.assign(chrome, {
      tabs: { onUpdated, sendMessage: vi.fn(async () => undefined) },
      windows: {
        onRemoved,
        create: (data: { url: string }, callback: (window: unknown) => void) => {
          const window = { id: nextId++, type: 'popup', tabs: [{ id: 1, url: data.url }] } as unknown as chrome.windows.Window;
          windows.push(window);
          callback(window);
          onUpdated.emit(1, { status: 'complete' });
        },
        get: async (id: number) => {
          const window = windows.find(item => item.id === id);
          if (!window) throw new Error('no window');
          return window;
        },
        getAll: async () => windows,
        remove: closeWindow,
      },
    });
  });

  afterEach(removeFakeChrome);

  it('marks a report only for a page of Adena', async () => {
    const { send } = await startWorker();
    await send({ ...open, request: { ...request, storageDeposit: { grossUgnot: '5' } }, threadId: 't1' });
    expect(await activity()).toMatchObject({ threadId: 't1' });
    await closeWindow(windows[0].id ?? 0);
    await stateBecomes('rejected');
    const reported = { type: AI_ACTIVITY_REPORTED, id: (await activity())?.id, state: 'rejected' };
    await send(reported, { id: 'adena', url: 'https://evil.example' });
    expect(await activity()).not.toHaveProperty('reported');
    await send(reported);
    expect(await activity()).toMatchObject({ reported: 'rejected' });
  });

  it('opens the approval with the requester no web page can claim', async () => {
    const { send } = await startWorker();
    expect(await send(open)).toEqual({ ok: true, status: 'started' });
    expect(windows).toHaveLength(1);
    expect(windows[0].tabs?.[0].url).toContain('&protocol=adena-ai:&');
  });

  it.each([
    ['a web page or its content script', { id: 'adena', url: 'https://evil.example/', tab: { windowId: 1 } }],
    ['another extension', { id: 'other', url: `${TEST_ORIGIN}/popup.html` }],
  ])('ignores %s', async (_name, sender) => {
    const { send } = await startWorker();
    expect(await send(open, sender)).toBeUndefined();
    expect(windows).toHaveLength(0);
    await send(open);
    expect(await send({ type: AI_TRANSACTION_SUBMIT, requestKey: requestKey(), hash: HASH }, sender)).toBeUndefined();
    expect((await activity())?.state).toBe('reviewing');
  });

  it('refuses while the beta is turned off', async () => {
    areas.local.set('ADENA_LABS_AI_ENABLED', false);
    const { send } = await startWorker();
    expect(await send(open)).toEqual({ ok: false, reason: 'disabled' });
  });

  it('refuses for an account that has not agreed to AI mode', async () => {
    areas.local.set('ADENA_AI_CONSENTS', ['g1someoneelse']);
    const { send } = await startWorker();
    expect(await send(open)).toEqual({ ok: false, reason: 'disabled' });
    expect(windows).toHaveLength(0);
  });

  it('does not take the message before the broadcast for the answer', async () => {
    const { send } = await startWorker();
    await send(open);
    const key = requestKey();
    expect(await send({ type: AI_TRANSACTION_SUBMIT, requestKey: key, hash: HASH }, page(10))).toEqual({ accepted: true });
    expect(windows).toHaveLength(1);
    expect((await activity())?.state).toBe('submitted');

    await send({ key, status: 'success', type: 'TRANSACTION_SUCCESS', data: {} }, page(10));
    await stateBecomes('confirmed');
    await vi.waitFor(() => expect(windows).toHaveLength(0));
  });

  it('accepts the answer only from the approval window', async () => {
    const { send } = await startWorker();
    await send(open);
    await send({ key: requestKey(), status: 'failure', type: 'TRANSACTION_REJECTED' }, page(99));
    expect(windows).toHaveLength(1);
    expect((await activity())?.state).toBe('reviewing');
    await closeWindow(10);
    await stateBecomes('rejected');
  });

  it('looks for the transaction when the window closes after it was sent', async () => {
    const { send } = await startWorker();
    await send(open);
    await send({ type: AI_TRANSACTION_SUBMIT, requestKey: requestKey(), hash: HASH }, page(10));
    await closeWindow(10);
    await stateBecomes('confirmed');
  });

  it('stays open when a web page asks for its own approval', async () => {
    const { send, common } = await startWorker();
    await send(open);
    await common.removePopups();
    expect(windows).toHaveLength(1);
  });

  it('stays open on the Ledger screen after a restart when a web page asks for its own approval', async () => {
    await (await startWorker()).send(open);
    await vi.waitFor(async () => expect(await activity()).toMatchObject({ windowId: 10 }));
    // The Ledger screen drops the query that marks the window.
    windows[0].tabs = [{ id: 1, url: `${TEST_ORIGIN}/popup.html#/approve/wallet/transaction/loading` }] as chrome.tabs.Tab[];
    const { common } = await startWorker();
    await common.removePopups();
    expect(windows).toHaveLength(1);
  });

  it('keeps the result on screen when a health check fails after the answer', async () => {
    const { send } = await startWorker();
    await send(open);
    const key = requestKey();
    await send({ type: AI_TRANSACTION_SUBMIT, requestKey: key, hash: HASH }, page(10));
    await send({ key, status: 'success', type: 'TRANSACTION_SUCCESS', data: {}, keepApprovalOpen: true }, page(10));
    await stateBecomes('confirmed');
    await send({ key, status: 'failure', type: 'NETWORK_TIMEOUT', data: {} }, page(10));
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(windows).toHaveLength(1);
  });

  it('reports a window that could not be opened, not a rejection', async () => {
    const { send, takeApprovalSlot } = await startWorker();
    chrome.windows.create = ((_data: never, callback: (window: unknown) => void) =>
      callback(undefined)) as unknown as typeof chrome.windows.create;
    expect(await send(open)).toEqual({ ok: false, reason: 'failed' });
    expect(await activity()).toBeUndefined();
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('frees the slot when the window closed before anyone listened', async () => {
    const { send, takeApprovalSlot } = await startWorker();
    const { create } = chrome.windows;
    chrome.windows.create = ((data: never, callback: (window: unknown) => void) =>
      create(data, (window) => {
        windows = [];
        callback(window);
      })) as unknown as typeof create;
    await send(open);
    await stateBecomes('rejected');
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('never opens beside an agent approval, in either order', async () => {
    const { send, takeApprovalSlot } = await startWorker();
    const [release, reply] = await Promise.all([takeApprovalSlot(), send(open)]);
    expect(reply).toEqual({ ok: false, reason: 'approval_pending' });
    expect(await activity()).toBeUndefined();
    release?.();
    await send(open);
    expect(await takeApprovalSlot()).toBeNull();
    await closeWindow(10);
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('hears the answer of an approval from before a restart and closes it', async () => {
    await (await startWorker()).send(open);
    const key = requestKey();
    await vi.waitFor(async () => expect(await activity()).toMatchObject({ windowId: 10 }));
    const { send } = await startWorker();
    expect(await send({ type: AI_TRANSACTION_SUBMIT, requestKey: key, hash: HASH }, page(10))).toEqual({ accepted: true });
    await send({ key, status: 'success', type: 'TRANSACTION_SUCCESS', data: {} }, page(10));
    await stateBecomes('confirmed');
    await vi.waitFor(() => expect(windows).toHaveLength(0));
  });

  it('ends an approval from before a restart when its window closes', async () => {
    await (await startWorker()).send(open);
    await vi.waitFor(async () => expect(await activity()).toMatchObject({ windowId: 10 }));
    await startWorker();
    expect((await activity())?.state).toBe('reviewing');
    await closeWindow(10);
    await stateBecomes('rejected');
  });
});
