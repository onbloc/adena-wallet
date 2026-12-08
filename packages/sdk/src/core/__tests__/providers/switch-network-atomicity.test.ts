import { JSONRPCProvider, Wallet as TM2Wallet } from '@gnolang/tm2-js-client';
import type { Mock } from 'vitest';

import { GnoWalletProvider } from '../../../providers';
import { GNO_ADDRESS_PREFIX } from '../../constants/chains.constant';
import { NetworkInfo, WalletResponseFailureType, WalletResponseSuccessType } from '../../types';

// `JSONRPCProvider.create` performs a version-detection round trip, so it
// rejects for an unreachable node.
vi.mock('@gnolang/tm2-js-client', async importOriginal => ({
  ...(await importOriginal<typeof import('@gnolang/tm2-js-client')>()),
  JSONRPCProvider: { create: vi.fn() },
}));

const createMock = JSONRPCProvider.create as unknown as Mock;

const networkA: NetworkInfo = {
  chainId: 'chain-a',
  networkName: 'Chain A',
  rpcUrl: 'https://a.example',
  addressPrefix: GNO_ADDRESS_PREFIX,
  indexerUrl: null,
};

const networkB: NetworkInfo = {
  chainId: 'chain-b',
  networkName: 'Chain B',
  rpcUrl: 'https://b.example',
  addressPrefix: GNO_ADDRESS_PREFIX,
  indexerUrl: null,
};

const networkC: NetworkInfo = {
  chainId: 'chain-c',
  networkName: 'Chain C',
  rpcUrl: 'https://c.example',
  addressPrefix: GNO_ADDRESS_PREFIX,
  indexerUrl: null,
};

/** A stand-in provider that remembers which endpoint produced it. */
const providerFor = (rpcUrl: string): unknown => ({ rpcUrl });

describe('GnoWalletProvider.switchNetwork atomicity', () => {
  let provider: GnoWalletProvider;
  let wallet: TM2Wallet;
  let connected: { rpcUrl: string } | null;

  const reportedChainId = async (): Promise<string | undefined> => {
    const response = await provider.getNetwork();
    return response.data?.chainId;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    // `switchNetwork` logs the rejection it swallows.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    connected = null;

    wallet = {
      connect: vi.fn((p: { rpcUrl: string }) => {
        connected = p;
      }),
    } as unknown as TM2Wallet;

    createMock.mockImplementation(async (rpcUrl: string) => providerFor(rpcUrl));

    provider = new GnoWalletProvider(wallet, [networkA, networkB, networkC]);
    await provider.switchNetwork({ chainId: networkA.chainId });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts on the network it was switched to', async () => {
    expect(await reportedChainId()).toBe(networkA.chainId);
    expect(connected).toEqual({ rpcUrl: networkA.rpcUrl });
  });

  it('keeps the reported chain and the active provider in sync when the RPC connection is refused', async () => {
    createMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:26657'));

    const response = await provider.switchNetwork({ chainId: networkB.chainId });

    expect(response.type).toBe(WalletResponseFailureType.NETWORK_TIMEOUT);
    // Both still describe chain A — the failed switch committed nothing.
    expect(await reportedChainId()).toBe(networkA.chainId);
    expect(connected).toEqual({ rpcUrl: networkA.rpcUrl });
  });

  it('does not notify listeners when the switch fails', async () => {
    const callback = vi.fn();
    provider.onChangeNetwork({ callback });

    createMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:26657'));
    await provider.switchNetwork({ chainId: networkB.chainId });

    expect(callback).not.toHaveBeenCalled();
  });

  it('recovers once the endpoint becomes reachable again', async () => {
    createMock.mockRejectedValueOnce(new Error('connect ECONNREFUSED 127.0.0.1:26657'));
    await provider.switchNetwork({ chainId: networkB.chainId });

    const response = await provider.switchNetwork({ chainId: networkB.chainId });

    expect(response.type).toBe(WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS);
    expect(await reportedChainId()).toBe(networkB.chainId);
    expect(connected).toEqual({ rpcUrl: networkB.rpcUrl });
  });

  describe('overlapping switches', () => {
    /** Lets queued continuations run without waiting on a superseded attempt. */
    const flush = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

    /** Hands back a resolver per endpoint so the factory can be settled out of order. */
    const deferProviders = (): Record<string, (value: unknown) => void> => {
      const resolvers: Record<string, (value: unknown) => void> = {};
      createMock.mockImplementation(
        (rpcUrl: string) =>
          new Promise((resolve) => {
            resolvers[rpcUrl] = resolve;
          }),
      );
      return resolvers;
    };

    it('keeps reported and active in sync when the superseded switch resolves last', async () => {
      const resolvers = deferProviders();

      const slow = provider.switchNetwork({ chainId: networkB.chainId });
      const fast = provider.switchNetwork({ chainId: networkC.chainId });

      // C started second but settles first, then the stale B connection lands.
      resolvers[networkC.rpcUrl](providerFor(networkC.rpcUrl));
      await fast;
      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await slow;

      expect(await reportedChainId()).toBe(networkC.chainId);
      // B must never become the active provider after C has committed.
      expect(connected).toEqual({ rpcUrl: networkC.rpcUrl });
    });

    it('keeps reported and active in sync when the superseded switch resolves first', async () => {
      const resolvers = deferProviders();

      const slow = provider.switchNetwork({ chainId: networkB.chainId });
      const fast = provider.switchNetwork({ chainId: networkC.chainId });

      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await flush();

      // B lost ownership before it resolved, so the wallet is still on A. It
      // has not settled either — a superseded attempt waits for the winner.
      expect(await reportedChainId()).toBe(networkA.chainId);
      expect(connected).toEqual({ rpcUrl: networkA.rpcUrl });

      resolvers[networkC.rpcUrl](providerFor(networkC.rpcUrl));
      await Promise.all([slow, fast]);

      expect(await reportedChainId()).toBe(networkC.chainId);
      expect(connected).toEqual({ rpcUrl: networkC.rpcUrl });
    });

    it('does not let an in-flight connect() overwrite a newer switch', async () => {
      const resolvers = deferProviders();

      // `connect()` targets the current network (A) and is still in flight.
      const connecting = provider.connect();
      const switching = provider.switchNetwork({ chainId: networkB.chainId });

      // The switch lands first, then the older connect factory resolves.
      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await switching;
      resolvers[networkA.rpcUrl](providerFor(networkA.rpcUrl));
      await connecting;

      expect(await reportedChainId()).toBe(networkB.chainId);
      expect(connected).toEqual({ rpcUrl: networkB.rpcUrl });
    });

    it('does not let an in-flight connect() install ahead of a pending switch', async () => {
      const resolvers = deferProviders();

      const connecting = provider.connect();
      const switching = provider.switchNetwork({ chainId: networkB.chainId });

      // The older connect resolves first; it has already lost ownership.
      resolvers[networkA.rpcUrl](providerFor(networkA.rpcUrl));
      await flush();
      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await Promise.all([connecting, switching]);

      expect(await reportedChainId()).toBe(networkB.chainId);
      expect(connected).toEqual({ rpcUrl: networkB.rpcUrl });
    });

    it('reports the outcome of the attempt that took over, not a guess', async () => {
      const resolvers = deferProviders();

      const connecting = provider.connect();
      const switching = provider.switchNetwork({ chainId: networkB.chainId });

      // The superseded connect resolves while B is still in flight, so it has
      // no landed attempt to read state from — it has to wait for B.
      resolvers[networkA.rpcUrl](providerFor(networkA.rpcUrl));
      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await switching;

      // `false` here makes ConnectionManager mark the wallet DISCONNECTED
      // even though B connected it.
      await expect(connecting).resolves.toBe(true);
      expect(connected).toEqual({ rpcUrl: networkB.rpcUrl });
    });

    it('stays connected when the attempt that took over fails and a provider is installed', async () => {
      const rejecters: Record<string, (reason: unknown) => void> = {};
      const resolvers: Record<string, (value: unknown) => void> = {};
      createMock.mockImplementation(
        (rpcUrl: string) =>
          new Promise((resolve, reject) => {
            resolvers[rpcUrl] = resolve;
            rejecters[rpcUrl] = reject;
          }),
      );

      const connecting = provider.connect();
      const switching = provider.switchNetwork({ chainId: networkB.chainId });

      resolvers[networkA.rpcUrl](providerFor(networkA.rpcUrl));
      rejecters[networkB.rpcUrl](new Error('connect ECONNREFUSED 127.0.0.1:26657'));
      const response = await switching;

      // B never connected, so the provider installed before this race is still
      // the active one and the wallet is still on A.
      expect(response.type).toBe(WalletResponseFailureType.NETWORK_TIMEOUT);
      await expect(connecting).resolves.toBe(true);
      expect(await reportedChainId()).toBe(networkA.chainId);
      expect(connected).toEqual({ rpcUrl: networkA.rpcUrl });
    });

    it('reports disconnected when the attempt that took over fails with nothing installed', async () => {
      const rejecters: Record<string, (reason: unknown) => void> = {};
      const resolvers: Record<string, (value: unknown) => void> = {};
      createMock.mockImplementation(
        (rpcUrl: string) =>
          new Promise((resolve, reject) => {
            resolvers[rpcUrl] = resolve;
            rejecters[rpcUrl] = reject;
          }),
      );

      // A provider that has never connected, so there is nothing to fall back on.
      const fresh = new GnoWalletProvider(wallet, [networkA, networkB]);

      const connecting = fresh.connect();
      const switching = fresh.switchNetwork({ chainId: networkB.chainId });

      resolvers[networkA.rpcUrl](providerFor(networkA.rpcUrl));
      rejecters[networkB.rpcUrl](new Error('connect ECONNREFUSED 127.0.0.1:26657'));
      await switching;

      await expect(connecting).resolves.toBe(false);
    });

    it('never installs a provider for a switch that lost ownership', async () => {
      const resolvers = deferProviders();

      const slow = provider.switchNetwork({ chainId: networkB.chainId });
      const fast = provider.switchNetwork({ chainId: networkC.chainId });

      resolvers[networkC.rpcUrl](providerFor(networkC.rpcUrl));
      await fast;
      resolvers[networkB.rpcUrl](providerFor(networkB.rpcUrl));
      await slow;

      const installed = (wallet.connect as unknown as Mock<(p: { rpcUrl: string }) => void>).mock.calls.map(
        ([p]) => p.rpcUrl,
      );
      expect(installed).not.toContain(networkB.rpcUrl);
    });
  });
});
