import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity, deviceActivitySource } from '@common/ai/ai-activity';
import {
  AI_ACTIVITY_REFRESH,
  AI_ACTIVITY_REPORTED,
  AI_ACTIVITY_UNLINK,
  AI_SEND_PORT,
  AI_TRANSACTION_SUBMIT,
} from '@common/ai/ai-transaction-messages';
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
  getAccounts: async (): Promise<unknown[]> => [core.account],
  getCurrentNetwork: async () => ({ chainId: 'onyx-1', rpcUrl: 'https://rpc', addressPrefix: 'g' }),
  getAgentPolicyKey: async () => ({ password: 'pw', salt: new Uint8Array(16) }),
};
vi.mock('@inject/message/methods/core', () => ({
  InjectCore: vi.fn(function InjectCore(): typeof core {
    return core;
  }),
}));
const lookup = vi.hoisted(() => vi.fn(async (): Promise<string | null> => 'confirmed'));
const panels = vi.hoisted(() => ({ kept: 0 }));
vi.mock('@inject/side-panel/side-panel-host', async importOriginal => ({
  ...(await importOriginal<object>()),
  keepSidePanels: () => {
    let kept = true;
    panels.kept += 1;
    return () => {
      if (kept) panels.kept -= 1;
      kept = false;
    };
  },
}));
vi.mock('@common/ai/ai-schedule-store', async importOriginal => ({
  ...(await importOriginal<object>()),
  // jsdom has its own Uint8Array, which the cipher refuses.
  sealSecret: async (secret: unknown): Promise<unknown> => secret,
}));
vi.mock('./lookup-transaction', () => ({ lookupTransaction: lookup }));
const workers = vi.hoisted(() => ({ schedules: [] as { withdraw: () => void }[] }));
vi.mock('./ai-schedules', async (importOriginal) => {
  const { AiSchedules } = await importOriginal<typeof import('./ai-schedules')>();
  return {
    AiSchedules: class extends AiSchedules {
      constructor(...args: ConstructorParameters<typeof AiSchedules>) {
        super(...args);
        workers.schedules.push(this);
      }
    },
  };
});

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

describe('AI transactions in the background', () => {
  let areas: ReturnType<typeof installFakeChrome>;
  let popups: unknown[];
  const onConnect = createEvent();

  const page = { id: 'adena', url: `${TEST_ORIGIN}/sidepanel.html#/x` };
  const webPage = { id: 'adena', url: 'https://evil.example/', tab: { windowId: 1 } };
  const open = { type: 'request', request, signer: OWNER, rpcUrl: 'https://rpc' };

  // A worker keeps nothing in memory from the one before it.
  const startWorker = async () => {
    onConnect.clear();
    vi.resetModules();
    const { initAiBackground, isAiBackgroundMessage } = await import('./ai-background');
    const { takeApprovalSlot } = await import('@inject/message/approval-slot');
    const background = initAiBackground(new MemoryProvider(), 'https://ai.example');
    const send = (message: Record<string, unknown>, sender: object = page): Promise<unknown> =>
      new Promise((resolve) => {
        if (isAiBackgroundMessage(message)) background.handleMessage(message, sender as chrome.runtime.MessageSender, resolve);
        else resolve(undefined);
      });
    const submit = (requestKey: unknown, sender?: object): Promise<unknown> =>
      send({ type: AI_TRANSACTION_SUBMIT, requestKey, hash: HASH }, sender);
    const connect = (sender: object = page, name = AI_SEND_PORT) => {
      const onMessage = createEvent();
      const onDisconnect = createEvent();
      const replies: Record<string, unknown>[] = [];
      const disconnect = vi.fn();
      onConnect.emit({ name, sender, onMessage, onDisconnect, disconnect, postMessage: (reply: never) => replies.push(reply) });
      return { post: onMessage.emit, close: onDisconnect.emit, replies, disconnect };
    };
    const request = async (message: object = open) => {
      const port = connect();
      port.post(message);
      await vi.waitFor(() => expect(port.replies).toHaveLength(1));
      return { ...port, reply: port.replies[0] };
    };
    return { send, submit, connect, request, takeApprovalSlot };
  };

  const activity = async (): Promise<AiActivity | undefined> =>
    (await deviceActivitySource.list({ chainId: 'onyx-1', owner: OWNER }))[0];
  const stateBecomes = (state: string): Promise<void> =>
    vi.waitFor(async () => expect((await activity())?.state).toBe(state));

  // The first load of the modules can take longer than one test may.
  beforeAll(async () => {
    installFakeChrome();
    Object.assign(chrome.runtime, { id: 'adena', onConnect });
    await import('./ai-background');
    removeFakeChrome();
  }, 60_000);

  beforeEach(() => {
    areas = installFakeChrome();
    areas.local.set('ADENA_LABS_AI_ENABLED', true);
    areas.local.set('ADENA_AI_CONSENTS', [OWNER]);
    popups = [];
    panels.kept = 0;
    Object.assign(chrome.runtime, { id: 'adena', onConnect });
    Object.assign(chrome, { windows: { getAll: async () => popups } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    removeFakeChrome();
  });

  it('records a send from its request to its block', async () => {
    const { request: start, submit, takeApprovalSlot } = await startWorker();
    const { post, reply } = await start({ ...open, threadId: 't1' });
    expect(reply).toEqual({ ok: true, status: 'started', requestKey: expect.any(String) });
    expect(await activity()).toMatchObject({ state: 'reviewing', threadId: 't1' });
    expect(await takeApprovalSlot()).toBeNull();
    expect(panels.kept).toBe(1);
    expect(await submit(reply.requestKey)).toEqual({ accepted: true });
    expect((await activity())?.state).toBe('submitted');
    post({ type: 'answer', outcome: 'success' });
    await stateBecomes('confirmed');
    expect(panels.kept).toBe(0);
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('marks a report only for a page of Adena', async () => {
    const { request: start, send } = await startWorker();
    (await start()).post({ type: 'answer', outcome: 'failure', notSent: true });
    await stateBecomes('rejected');
    const reported = { type: AI_ACTIVITY_REPORTED, id: (await activity())?.id, state: 'rejected' };
    await send(reported, webPage);
    expect(await activity()).not.toHaveProperty('reported');
    await send(reported);
    expect(await activity()).toMatchObject({ reported: 'rejected' });
  });

  it('takes the link to a deleted chat only from a page of Adena', async () => {
    const { request: start, send } = await startWorker();
    (await start({ ...open, threadId: 't1' })).post({ type: 'answer', outcome: 'failure', notSent: true });
    await stateBecomes('rejected');
    const unlink = { type: AI_ACTIVITY_UNLINK, chainId: 'onyx-1', owner: OWNER, threadId: 't1' };
    await send(unlink, webPage);
    expect(await activity()).toMatchObject({ threadId: 't1' });
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    expect(await send(unlink)).toEqual({ unlinked: false });
    expect(await activity()).toMatchObject({ threadId: 't1' });
    expect(await send(unlink)).toEqual({ unlinked: true });
    expect(await activity()).not.toHaveProperty('threadId');
  });

  it.each([
    ['a web page or its content script', webPage],
    ['another extension', { id: 'other', url: `${TEST_ORIGIN}/popup.html` }],
  ])('ignores %s', async (_name, sender) => {
    const { connect, request: start, submit } = await startWorker();
    const port = connect(sender);
    port.post(open);
    expect(port.disconnect).toHaveBeenCalled();
    expect(await activity()).toBeUndefined();
    const { reply } = await start();
    expect(await submit(reply.requestKey, sender)).toBeUndefined();
    expect((await activity())?.state).toBe('reviewing');
  });

  it('lets only its own pages reach the schedules', async () => {
    const { send } = await startWorker();
    const draft = {
      id: 'd1',
      expiresAt: Date.now() + 600_000,
      intervalSeconds: 60,
      checks: 2,
      maxRuns: 2,
      trigger: { kind: 'interval' },
      action: {
        kind: 'messages',
        messages: [{
          type: '/bank.MsgSend',
          value: { from_address: OWNER, to_address: `g1${'p'.repeat(38)}`, amount: '1ugnot' },
        }],
      },
    };
    const prepare = { type: 'ADENA_AI_SCHEDULE_PREPARE', draft, limits: { gasWanted: 1, gasFee: 1, maxDeposit: 0 } };
    expect(await send(prepare, webPage)).toBeUndefined();
    const reply = await send(prepare) as { ok: true; schedule: { id: string } };
    expect(reply).toMatchObject({ ok: true, schedule: { state: 'preparing', owner: OWNER, chainId: 'onyx-1' } });

    const stop = { type: 'ADENA_AI_SCHEDULE_STOP', id: reply.schedule.id };
    expect(await send(stop, webPage)).toBeUndefined();
    expect(await send(stop)).toEqual({ stopped: true });
    const unsent = { type: 'ADENA_AI_SCHEDULE_UNSENT', id: reply.schedule.id, hash: 'a'.repeat(64) };
    expect(await send(unsent, webPage)).toBeUndefined();
    expect(await send(unsent)).toEqual({ released: false });

    areas.local.set('ADENA_AI_CONSENTS', []);
    expect(await send(prepare)).toEqual({ ok: false, reason: 'disabled' });
  });

  it('ends the schedules as soon as the AI is turned off', async () => {
    const schedule = { id: 's1', accountId: 'a1', owner: OWNER, state: 'active', trigger: { kind: 'interval' }, action: { kind: 'messages', messages: [{ type: '/bank.MsgSend', value: { to_address: OWNER, amount: '1ugnot' } }] } };
    areas.local.set('ADENA_AI_SCHEDULES', [schedule]);
    await startWorker();
    await chrome.storage.local.set({ ADENA_AI_CONSENTS: [] });
    await vi.waitFor(() => expect(areas.local.get('ADENA_AI_SCHEDULES')).toMatchObject([{ state: 'failed', reason: 'disabled' }]));
  });

  describe('with the data consent of Firefox', () => {
    const DATA = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];
    const schedule = { id: 's1', owner: OWNER, state: 'active', trigger: { kind: 'interval' }, action: { kind: 'messages', messages: [{ type: '/bank.MsgSend', value: { to_address: OWNER, amount: '1ugnot' } }] } };
    const TOKEN = 'ADENA_AI_TOKEN:t';

    const stubFirefox = (getAll: () => Promise<{ data_collection?: string[] }>) => {
      const onRemoved = createEvent();
      vi.stubGlobal('browser', { permissions: { getAll, onRemoved } });
      return onRemoved;
    };
    const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 20));
    const expectTurnedOff = (): Promise<void> => vi.waitFor(() => {
      expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBe(false);
      expect(areas.local.get('ADENA_AI_CONSENTS')).toEqual([]);
      expect(areas.session.has(TOKEN)).toBe(false);
      expect(areas.local.get('ADENA_AI_SCHEDULES')).toMatchObject([{ state: 'failed', reason: 'disabled' }]);
    });
    const expectKept = async (): Promise<void> => {
      await settle();
      expect(areas.local.get('ADENA_LABS_AI_ENABLED')).toBe(true);
      expect(areas.session.has(TOKEN)).toBe(true);
    };

    beforeEach(() => {
      areas.local.set('ADENA_AI_SCHEDULES', [schedule]);
      areas.session.set(TOKEN, { accessToken: 'token', expiresAt: Date.now() + 600_000 });
    });

    it('turns the AI off when it is taken back while no page is open', async () => {
      let granted = DATA;
      const onRemoved = stubFirefox(async () => ({ data_collection: granted }));
      await startWorker();
      await expectKept();
      granted = [];
      onRemoved.emit({ data_collection: ['locationInfo'] });
      await expectTurnedOff();
    });

    it('voids a schedule check under way as soon as a permission is removed', async () => {
      // Every data permission stays, so no settings change does this instead.
      const onRemoved = stubFirefox(async () => ({ data_collection: DATA }));
      await startWorker();
      await settle();
      const withdraw = vi.spyOn(workers.schedules[workers.schedules.length - 1], 'withdraw');
      onRemoved.emit({ data_collection: ['locationInfo'] });
      expect(withdraw).toHaveBeenCalledOnce();
    });

    it('ends a schedule of a locked wallet also where no consent is left to turn off', async () => {
      // As after removing the account: only the consent of the browser tells that it is off.
      areas.local.set('ADENA_AI_CONSENTS', []);
      stubFirefox(async () => ({ data_collection: [] }));
      const locked = vi.spyOn(core, 'getAgentPolicyKey').mockResolvedValue(null as never);
      const { send } = await startWorker();
      await send({ type: 'ADENA_AI_SCHEDULE_TICK' });
      await vi.waitFor(() =>
        expect(areas.local.get('ADENA_AI_SCHEDULES')).toMatchObject([{ state: 'failed', reason: 'disabled' }]));
      locked.mockRestore();
    });

    it('turns the AI off when it starts after it was taken back', async () => {
      stubFirefox(async () => ({ data_collection: [] }));
      await startWorker();
      await expectTurnedOff();
    });

    it('leaves a new Firefox alone, which has not asked yet', async () => {
      areas.local.set('ADENA_AI_CONSENTS', []);
      areas.local.set('ADENA_AI_SCHEDULES', []);
      stubFirefox(async () => ({ data_collection: [] }));
      await startWorker();
      await expectKept();
    });

    it('keeps the AI where the browser has no such permission', async () => {
      stubFirefox(async () => ({}));
      await startWorker();
      await expectKept();
    });

    it('neither sends nor turns anything off while it cannot be read', async () => {
      stubFirefox(async () => {
        throw new Error('no');
      });
      const { request: start, send } = await startWorker();
      const { reply } = await start();
      expect(reply).toEqual({ ok: false, reason: 'failed' });
      await send({ type: 'ADENA_AI_SCHEDULE_TICK' });
      await expectKept();
      expect(areas.local.get('ADENA_AI_SCHEDULES')).toMatchObject([{ state: 'active' }]);
    });
  });

  it('leaves the ports of others alone', async () => {
    const { connect } = await startWorker();
    expect(connect(webPage, 'other').disconnect).not.toHaveBeenCalled();
  });

  it.each([
    ['the beta is turned off', () => areas.local.set('ADENA_LABS_AI_ENABLED', false)],
    ['the account has not agreed to AI mode', () => areas.local.set('ADENA_AI_CONSENTS', ['g1someoneelse'])],
  ])('refuses while %s', async (_name, arrange) => {
    arrange();
    const { request: start, takeApprovalSlot } = await startWorker();
    expect((await start()).reply).toEqual({ ok: false, reason: 'disabled' });
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('ends and frees the slot when the page closes before it sent', async () => {
    const { request: start, submit, takeApprovalSlot } = await startWorker();
    const { close, reply } = await start();
    close();
    await stateBecomes('rejected');
    expect(await submit(reply.requestKey)).toEqual({ accepted: false });
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('ends a page that closed while its request was checked', async () => {
    const { connect, takeApprovalSlot } = await startWorker();
    const port = connect();
    port.post(open);
    port.close();
    await stateBecomes('rejected');
    expect(port.replies).toEqual([]);
    expect(panels.kept).toBe(0);
    await vi.waitFor(async () => expect(await takeApprovalSlot()).not.toBeNull());
  });

  it('looks for the transaction when the page closes after it was sent', async () => {
    const { request: start, submit } = await startWorker();
    const { close, reply } = await start();
    await submit(reply.requestKey);
    close();
    await stateBecomes('confirmed');
  });

  it('takes only the first answer', async () => {
    const { request: start, submit } = await startWorker();
    const { post, close, reply } = await start();
    await submit(reply.requestKey);
    post({ type: 'answer', outcome: 'failure', notSent: true });
    post({ type: 'answer', outcome: 'success' });
    close();
    await stateBecomes('rejected');
  });

  it('never signs beside an agent approval, in either order', async () => {
    const { request: start, takeApprovalSlot } = await startWorker();
    const release = await takeApprovalSlot();
    expect((await start()).reply).toEqual({ ok: false, reason: 'approval_pending' });
    expect(panels.kept).toBe(0);
    expect(await activity()).toBeUndefined();
    release?.();
    const { close } = await start();
    expect(await takeApprovalSlot()).toBeNull();
    close();
    expect(await takeApprovalSlot()).not.toBeNull();
  });

  it('rejects a send that never reached its broadcast although a restart left it submitted', async () => {
    lookup.mockResolvedValue(null);
    try {
      const first = await startWorker();
      const { reply } = await first.request();
      await first.submit(reply.requestKey);
      const { send } = await startWorker();
      const refresh = { type: AI_ACTIVITY_REFRESH, notSent: reply.requestKey };
      await send(refresh, webPage);
      expect((await activity())?.state).toBe('submitted');
      await send(refresh);
      await stateBecomes('rejected');
    }
    finally {
      lookup.mockResolvedValue('confirmed');
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ['the beta is turned off', { ADENA_LABS_AI_ENABLED: false }],
    ['the consent of the account is removed', { ADENA_AI_CONSENTS: [] }],
  ])('does not allow the broadcast when %s after the request', async (_name, change) => {
    const { request: start, submit } = await startWorker();
    const { post, reply } = await start();
    await chrome.storage.local.set(change);
    expect(await submit(reply.requestKey)).toEqual({ accepted: false });
    post({ type: 'answer', outcome: 'failure', notSent: true });
    await stateBecomes('rejected');
    expect((await activity())?.hash).toBeUndefined();
  });

  it('does not allow the broadcast when the AI settings cannot be read', async () => {
    const { request: start, submit } = await startWorker();
    const { reply } = await start();
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    vi.spyOn(chrome.storage.local, 'get').mockImplementation((async (keys: string[]) => {
      if ([keys].flat().includes('ADENA_AI_CONSENTS')) throw new Error('no');
      return get(keys);
    }) as never);
    expect(await submit(reply.requestKey)).toEqual({ accepted: false });
    expect((await activity())?.state).toBe('reviewing');
  });

  it('allows the broadcast when another address loses its consent', async () => {
    areas.local.set('ADENA_AI_CONSENTS', [OWNER, 'g1someoneelse']);
    const { request: start, submit } = await startWorker();
    const { reply } = await start();
    await chrome.storage.local.set({ ADENA_AI_CONSENTS: [OWNER] });
    expect(await submit(reply.requestKey)).toEqual({ accepted: true });
  });

  it('still finds the result of a sent transaction after the AI was turned off', async () => {
    const { request: start, submit } = await startWorker();
    const { reply } = await start();
    await submit(reply.requestKey);
    await chrome.storage.local.set({ ADENA_LABS_AI_ENABLED: false, ADENA_AI_CONSENTS: [] });
    await startWorker();
    await stateBecomes('confirmed');
  });

  it('ends a send from before a restart', async () => {
    const { reply } = await (await startWorker()).request();
    const { submit } = await startWorker();
    await stateBecomes('rejected');
    expect(await submit(reply.requestKey)).toEqual({ accepted: false });
  });
});
