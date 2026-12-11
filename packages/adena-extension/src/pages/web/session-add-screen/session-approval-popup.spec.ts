import { approveSessionViaPopup } from './session-approval-popup';

describe('approveSessionViaPopup', () => {
  type Listener = (message: unknown) => void;

  const install = (): {
    remove: ReturnType<typeof vi.fn>;
    answer: (build: (key: string) => unknown) => void;
  } => {
    let onMessage: Listener | undefined;
    let url = '';
    const remove = vi.fn().mockResolvedValue(undefined);
    (globalThis as unknown as { chrome: unknown }).chrome = {
      runtime: {
        getURL: (path: string): string => `chrome-extension://adena/${path}`,
        onMessage: {
          addListener: (listener: Listener): void => {
            onMessage = listener;
          },
          removeListener: vi.fn(),
        },
      },
      windows: {
        create: (data: chrome.windows.CreateData, callback: (w: { id: number }) => void): void => {
          url = data.url as string;
          callback({ id: 9 });
        },
        remove,
        onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
    const answer = (build: (key: string) => unknown): void => {
      const key = new URLSearchParams(url.split('?')[1]).get('key') as string;
      onMessage?.(build(key));
    };
    return { remove, answer };
  };

  const approve = (): ReturnType<typeof approveSessionViaPopup> =>
    approveSessionViaPopup({ type: '/vm.m_create_session', value: {} }, 1, 1, 'dev', 'http://rpc', 'acc');

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
  });

  it('keeps the popup on its result screen when the answer says so', async () => {
    const { remove, answer } = install();
    const result = approve();

    answer(key => ({ key, status: 'success', data: { hash: 'h' }, keepApprovalOpen: true }));

    await expect(result).resolves.toEqual({ ok: true, hash: 'h' });
    expect(remove).not.toHaveBeenCalled();
  });

  it('closes the popup on an ordinary answer', async () => {
    const { remove, answer } = install();
    const result = approve();

    answer(key => ({ key, status: 'failure', message: 'rejected' }));

    await expect(result).resolves.toEqual({ ok: false, reason: 'rejected' });
    expect(remove).toHaveBeenCalledWith(9);
  });
});
