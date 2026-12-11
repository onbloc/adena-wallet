import { EstablishSite, WalletEstablishRepository } from '@repositories/wallet';
import { ChainRegistry } from 'adena-module';

import { runEstablishTransaction } from './establish-transaction';
import { WalletEstablishService } from './wallet-establish';

const ACCOUNT = 'acc-1';
const HOSTNAME = 'dapp.example';

// jsdom has no Web Locks; this stands in for the browser's named locks.
const installWebLocks = (): void => {
  const tails = new Map<string, Promise<unknown>>();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      request: (name: string, task: () => Promise<unknown>): Promise<unknown> => {
        const run = (tails.get(name) ?? Promise.resolve()).then(task);
        tails.set(name, run.catch(() => undefined));
        return run;
      },
    },
  });
};

const makeService = (
  initial: EstablishSite[],
): { service: WalletEstablishService; sites: () => EstablishSite[] } => {
  let store: { [accountId: string]: EstablishSite[] } = { [ACCOUNT]: initial };
  const repository = {
    getEstablishedSites: async (): Promise<typeof store> => store,
    updateEstablishedSitesWith: async (updater: (sites: typeof store) => typeof store): Promise<void> => {
      store = updater(store);
    },
  } as unknown as WalletEstablishRepository;
  const chainRegistry = {
    getChainByChainId: (): unknown => ({ chainGroup: 'gno' }),
    listNetworkProfilesByChain: (): unknown => [{ chainGroup: 'gno', chainId: 'gnoland-1' }],
  } as unknown as ChainRegistry;
  return {
    service: new WalletEstablishService(repository, chainRegistry),
    sites: () => store[ACCOUNT],
  };
};

const gate = (): { wait: Promise<void>; open: () => void } => {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
};

describe('runEstablishTransaction', () => {
  afterEach(() => {
    delete (navigator as unknown as { locks?: unknown }).locks;
  });

  it('restores the committed connection when two overlapping requests for a site are cancelled', async () => {
    installWebLocks();
    const original: EstablishSite = {
      hostname: HOSTNAME,
      chainId: 'gnoland-1',
      account: ACCOUNT,
      name: 'Original',
      favicon: null,
      establishedTime: '1',
    };
    const { service, sites } = makeService([original]);
    const request = (name: string, held: Promise<void>, ended: () => boolean): Promise<boolean> =>
      runEstablishTransaction(
        HOSTNAME,
        [
          async () => {
            const revert = await service.establishBy(ACCOUNT, 'gnoland-1', {
              hostname: HOSTNAME,
              accountId: ACCOUNT,
              appName: name,
            });
            await held;
            return () => service.revertEstablish(revert);
          },
        ],
        ended,
      );

    const firstWrite = gate();
    const secondWrite = gate();
    let firstEnded = false;
    let secondEnded = false;
    const first = request('First', firstWrite.wait, () => firstEnded);
    await new Promise(resolve => setTimeout(resolve));
    const second = request('Second', secondWrite.wait, () => secondEnded);
    await new Promise(resolve => setTimeout(resolve));

    firstEnded = true;
    firstWrite.open();
    expect(await first).toBe(false);
    secondEnded = true;
    secondWrite.open();
    expect(await second).toBe(false);

    expect(sites()).toEqual([original]);
  });

  it('undoes the writes already made when a later write fails', async () => {
    const undo = vi.fn(async () => undefined);

    await expect(
      runEstablishTransaction(
        HOSTNAME,
        [
          async (): Promise<typeof undo> => undo,
          async (): Promise<typeof undo> => Promise.reject(new Error('storage failed')),
        ],
        () => false,
      ),
    ).rejects.toThrow('storage failed');
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it('undoes one write at a time, newest first', async () => {
    const order: string[] = [];
    const undo = (name: string) => async (): Promise<void> => {
      order.push(`start ${name}`);
      await new Promise(resolve => setTimeout(resolve));
      order.push(`end ${name}`);
    };

    let ended = false;
    const kept = await runEstablishTransaction(
      HOSTNAME,
      [
        async (): Promise<() => Promise<void>> => undo('first'),
        async (): Promise<() => Promise<void>> => {
          ended = true;
          return undo('second');
        },
      ],
      () => ended,
    );

    expect(kept).toBe(false);

    expect(order).toEqual(['start second', 'end second', 'start first', 'end first']);
  });

  it('writes nothing for a request that ended while waiting for the site lock', async () => {
    installWebLocks();
    const earlierWrite = gate();
    const earlier = runEstablishTransaction(
      HOSTNAME,
      [async (): Promise<() => Promise<void>> => {
        await earlierWrite.wait;
        return async () => undefined;
      }],
      () => false,
    );
    await new Promise(resolve => setTimeout(resolve));
    let ended = false;
    const write = vi.fn(async (): Promise<() => Promise<void>> => async () => undefined);
    const waiting = runEstablishTransaction(HOSTNAME, [write], () => ended);

    ended = true;
    earlierWrite.open();

    expect(await earlier).toBe(true);
    expect(await waiting).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('undoes the writes when the request cannot be reserved after writing', async () => {
    const undo = vi.fn(async () => undefined);

    const kept = await runEstablishTransaction(
      HOSTNAME,
      [async (): Promise<typeof undo> => undo],
      () => false,
      async () => false,
    );

    expect(kept).toBe(false);
    expect(undo).toHaveBeenCalledTimes(1);
  });
});
