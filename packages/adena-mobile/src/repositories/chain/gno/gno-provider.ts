import { GnoJSONRPCProvider } from '@gnolang/gno-js-client';
import { Tm2Client } from '@gnolang/tm2-js-client';

import { assertSecureRpcUrl } from '../../../utils/rpc-url';

export type GnoProvider = GnoJSONRPCProvider;

export type GnoProviderFactory = (rpcUrl: string) => Promise<GnoProvider>;

// The RPC transport has no timeout of its own, so a stalled connection would hang forever.
export const DEFAULT_GNO_RPC_TIMEOUT_MS = 12_000;

// Longer than the node's own broadcast_tx_commit wait, so a slow commit still reports its verdict.
export const DEFAULT_GNO_BROADCAST_TIMEOUT_MS = 30_000;

export class GnoRpcTimeoutError extends Error {
  constructor(readonly operation: string, readonly timeoutMs: number) {
    super(`Gno RPC ${operation} timed out after ${timeoutMs}ms`);
    this.name = 'GnoRpcTimeoutError';
  }
}

// Read-only calls only. A timed-out broadcast could still land, so GnoChainRepository bounds it itself and reports it as pending.
const READ_METHODS: ReadonlySet<string> = new Set([
  'abciQuery',
  'estimateGas',
  'evaluateExpression',
  'getAccount',
  'getAccountNumber',
  'getAccountSequence',
  'getBalance',
  'getBlock',
  'getBlockNumber',
  'getBlockResult',
  'getConsensusParams',
  'getFileContent',
  'getFunctionSignatures',
  'getGasPrice',
  'getNetwork',
  'getRealmPaths',
  'getRenderOutput',
  'getSession',
  'getSessions',
  'getStatus',
  'getTransaction',
]);

export const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new GnoRpcTimeoutError(operation, timeoutMs)), timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

// Wraps the read methods of a provider with a timeout; every other member passes through untouched.
export const withReadTimeout = <T extends object>(provider: T, timeoutMs: number): T =>
  new Proxy(provider, {
    get(target, property, receiver): unknown {
      const value = Reflect.get(target, property, receiver);

      if (typeof property !== 'string' || !READ_METHODS.has(property) || typeof value !== 'function') {
        return value;
      }

      return (...args: unknown[]): Promise<unknown> => withTimeout(Promise.resolve(value.apply(target, args)), timeoutMs, property);
    },
  });

// Reuses one provider per RPC endpoint.
export const createCachedGnoProviderFactory = (timeoutMs = DEFAULT_GNO_RPC_TIMEOUT_MS): GnoProviderFactory => {
  const cache = new Map<string, Promise<GnoProvider>>();

  return (rpcUrl: string) => {
    try {
      assertSecureRpcUrl(rpcUrl);
    }
    catch (error) {
      return Promise.reject(error);
    }

    let provider = cache.get(rpcUrl);

    if (!provider) {
      // create() probes the node, so it is bounded too.
      provider = withTimeout(GnoJSONRPCProvider.create(rpcUrl), timeoutMs, 'connect').then(created => withReadTimeout(created, timeoutMs));
      provider.catch(() => cache.delete(rpcUrl));
      cache.set(rpcUrl, provider);
    }

    return provider;
  };
};

// POSTs `body` to exactly `url`, refusing redirects; a 3xx is returned, not followed.
export type NoRedirectPost = (url: string, body: string, timeoutMs: number) => Promise<{ status: number; body: string }>;

type JsonRpcRequest = Parameters<RpcClient['execute']>[0];
type JsonRpcSuccessResponse = Awaited<ReturnType<RpcClient['execute']>>;
type RpcClient = Parameters<typeof Tm2Client.create>[0];

// JSON-RPC client whose request bodies reach only `url`: anything but a 2xx, a redirect included, fails.
export class NoRedirectRpcClient implements RpcClient {
  constructor(private readonly url: string, private readonly post: NoRedirectPost, private readonly timeoutMs: number) {}

  readonly execute = async (request: JsonRpcRequest): Promise<JsonRpcSuccessResponse> => {
    const { status, body } = await this.post(this.url, JSON.stringify(request), this.timeoutMs);

    if (status < 200 || status >= 300) {
      throw new Error(`Bad status on response: ${status}`);
    }

    const response = JSON.parse(body) as JsonRpcSuccessResponse & { error?: unknown };

    if (response.error !== undefined) {
      throw new Error(JSON.stringify(response.error));
    }

    return response;
  };

  readonly disconnect = (): void => {};
}

// The provider's constructor is protected; create() would connect through the redirect-following transport.
class NoRedirectGnoProvider extends GnoJSONRPCProvider {
  static from(client: Tm2Client): GnoProvider {
    return new NoRedirectGnoProvider(client);
  }
}

// Providers for payloads that must not follow a redirect (a signed simulation probe). Nothing is probed on creation.
export const createNoRedirectGnoProviderFactory = (post: NoRedirectPost, timeoutMs = DEFAULT_GNO_RPC_TIMEOUT_MS): GnoProviderFactory =>
  async (rpcUrl) => {
    assertSecureRpcUrl(rpcUrl);
    return withReadTimeout(NoRedirectGnoProvider.from(await Tm2Client.create(new NoRedirectRpcClient(rpcUrl, post, timeoutMs))), timeoutMs);
  };
