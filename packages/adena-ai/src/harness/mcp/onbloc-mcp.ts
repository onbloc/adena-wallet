import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker';
import { discoveredReadTool, type DiscoveredReadPermission } from './discovered-read-tool';
import { parseOnblocEndpoint } from './onbloc-endpoint';
import { gnoChainId, gnoPublicAddress, GNO_MAINNET_CHAIN } from './gno';
import type { RemoteTool, ToolSource } from '../core';

/** Supply the approved endpoint and chain pair from trusted application configuration, not user input. */
export type OnblocMcpConfig = Readonly<{
  endpoint: string;
  /** Defaults to GNO_MAINNET_CHAIN; the host must verify this server serves the configured chain. */
  chainId?: string;
  fetcher?: typeof fetch;
  allowLoopbackHttp?: true;
  /** Host assertion that this specific server enforces read-only access. Never derive from endpoint input or server hints. */
  trustedServerEnforcesReadOnly?: true;
}>;

/** The harness tool source for Onbloc reads on its configured chain and a valid public address. */
export function createOnblocToolSource({
  endpoint, chainId = GNO_MAINNET_CHAIN, fetcher, allowLoopbackHttp, trustedServerEnforcesReadOnly,
}: OnblocMcpConfig): ToolSource {
  const read = createOnblocReader({ endpoint, chainId, fetcher, allowLoopbackHttp, trustedServerEnforcesReadOnly });
  return async ({ account, chainId: runChainId }, signal) =>
    runChainId === chainId && gnoPublicAddress.safeParse(account).success ? read(account, signal) : new Map();
}

// Discovery supplies schemas, not authority. Only these host-reviewed reads may be exposed.
const account = { field: 'address' } as const;
const permissions: Readonly<Record<string, DiscoveredReadPermission>> = {
  get_native_balance: { requiredFields: [], account },
  get_nfts_balance: { requiredFields: [], account },
  get_token_balances: { requiredFields: [], account },
  list_account_transactions: { requiredFields: ['cursor', 'limit'], account },
  list_native_transfers: { requiredFields: ['page', 'limit'], account },
  list_token_transfers: {
    requiredFields: ['page', 'limit', 'tokenKey'], account: { ...account, unlessProvided: 'tokenKey' },
  },
  get_realm_info: { requiredFields: ['path'] },
  get_realm_source: { requiredFields: ['path', 'filename'] },
  get_token_info: { requiredFields: ['tokenKey'] },
  get_transaction: { requiredFields: ['txHash'] },
};
// Reads whose result only host code consumes may be larger than what a model is handed: a realm's
// function list is read to verify one function, and GnoSwap's staker lists 370 (about 45,000 chars).
const codeResultChars: Readonly<Record<string, number>> = { get_realm_info: 256_000 };
const maxDiscoveryPages = 4;
const maxDiscoveredTools = 32;
const maxCatalogChars = 32_000;

// Only these reviewed paginated reads have a known top-level `items` collection.
const paginatedReads: Readonly<Record<string, true>> = {
  list_account_transactions: true,
  list_native_transfers: true,
  list_token_transfers: true,
};

// The server's default page (20) overflows the result cap for an account with many transactions or transfers, which
// made the whole lookup fail. A missing or larger `limit` becomes this size; a smaller one is kept.
const accountPage = 10;
// A token's transfer list (by `tokenKey`) carries every event of each transaction, about 2.7k chars per item for GNS.
const tokenTransfersPage = 3;

function withPageSize(input: unknown, size: number): unknown {
  const base = input === undefined ? {} : input;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return input;
  const { limit } = base as { limit?: unknown };
  return limit === undefined || limit === null || (typeof limit === 'number' && limit > size) ? { ...base, limit: size } : input;
}

function pageSizeOf(name: string, input: unknown): number {
  if (name === 'list_token_transfers' && typeof input === 'object' && input !== null && 'tokenKey' in input && input.tokenKey) return tokenTransfersPage;
  return accountPage;
}

function limitItems(remote: RemoteTool, name: string): RemoteTool {
  return {
    ...remote,
    async execute(given, forCode) {
      const input = withPageSize(given, pageSizeOf(name, given));
      const result = await remote.execute(input, forCode);
      if (result.kind !== 'result' || !input || typeof input !== 'object' || !('limit' in input) ||
        !Number.isSafeInteger(input.limit) || typeof input.limit !== 'number' || input.limit <= 0 ||
        !result.value || typeof result.value !== 'object' || !('untrustedData' in result.value)) return result;
      const data = result.value.untrustedData;
      if (!data || typeof data !== 'object' || !('items' in data) || !Array.isArray(data.items) ||
        data.items.length <= input.limit) return result;
      return { kind: 'result', value: { ...result.value, untrustedData: { ...data, items: data.items.slice(0, input.limit) } } };
    },
  };
}

// The wallet's address is bound by the host, so the model sees only `tokenKey` and, asked for "my GNS transfers",
// passed the symbol, which the server rejects as an unknown token. Says which of the two lists each form reads.
const readDescriptions: Readonly<Record<string, string>> = {
  list_token_transfers: 'List indexed GRC20 and GRC721 movements grouped by transaction, newest first. Without arguments it lists the wallet\'s own movements of every token, which also answers a request about one of the wallet\'s tokens. Set tokenKey only to list one token\'s movements across all accounts, and only as a full token key, token ID or realm path such as gno.land/r/gnoswap/gns, never a bare symbol such as GNS.',
};

const withDescription = (remote: RemoteTool, name: string): RemoteTool =>
  Object.hasOwn(readDescriptions, name) ? { ...remote, definition: { ...remote.definition, description: readDescriptions[name] } } : remote;

export function createOnblocReader({
  endpoint, chainId = GNO_MAINNET_CHAIN, fetcher, allowLoopbackHttp, trustedServerEnforcesReadOnly,
}: OnblocMcpConfig) {
  if (!gnoChainId.safeParse(chainId).success) {
    throw new Error('Onbloc chain ID must contain 1–128 non-whitespace characters.');
  }
  const url = parseOnblocEndpoint(endpoint, allowLoopbackHttp);

  return async (address: string, signal: AbortSignal) => {
    const validator = new CfWorkerJsonSchemaValidator();
    const client = new Client({ name: 'ai-agent-harness', version: '0.1.0' }, { jsonSchemaValidator: validator });
    const transport = new StreamableHTTPClientTransport(url, { fetch: fetcher, requestInit: { redirect: 'error' } });
    const options = { signal, timeout: 12000 };
    // client.close() never sends the HTTP DELETE; end the server session first (best effort, may be 405).
    const end = async () => {
      await transport.terminateSession().catch(() => {});
      await client.close();
    };
    const close = () => { void end().catch(() => {}); };
    signal.addEventListener('abort', close, { once: true });
    const tools = new Map<string, RemoteTool>();
    try {
      if (signal.aborted) throw new Error('Onbloc discovery cancelled.');
      await client.connect(transport, options);
      let cursor: string | undefined;
      const cursors = new Set<string>();
      let pages = 0;
      let discovered = 0;
      let catalogChars = 0;
      const seen = new Set<string>();
      do {
        if (++pages > maxDiscoveryPages) throw new Error('Onbloc MCP discovery exceeded the page limit.');
        const page = await client.request({ method: 'tools/list', params: cursor === undefined ? {} : { cursor } }, ListToolsResultSchema, options);
        discovered += page.tools.length;
        catalogChars += JSON.stringify(page.tools).length;
        if (discovered > maxDiscoveredTools || catalogChars > maxCatalogChars) {
          throw new Error('Onbloc MCP discovery exceeded the catalog limit.');
        }
        for (const tool of page.tools) {
          const { name } = tool;
          if (!Object.hasOwn(permissions, name) && !trustedServerEnforcesReadOnly) continue;
          if (seen.has(name)) throw new Error('Duplicate Onbloc tool name.');
          seen.add(name);
          const remote = discoveredReadTool({
            tool,
            permission: Object.hasOwn(permissions, name) ? permissions[name] : undefined,
            trustedServerEnforcesReadOnly,
            context: { account: address, chainId },
            validator,
            codeResultChars: Object.hasOwn(codeResultChars, name) ? codeResultChars[name] : undefined,
            call: args => client.request({ method: 'tools/call', params: { name, arguments: args } }, CallToolResultSchema, options),
            accepts(data, input, accountBound) {
              const requestedHash = input.txHash;
              if (typeof requestedHash === 'string' && typeof data.txHash === 'string' &&
                requestedHash.toLowerCase() !== data.txHash.toLowerCase() && requestedHash !== data.txHashBase64) return false;
              return !((Object.hasOwn(data, 'network') && data.network !== chainId) ||
                (accountBound && ((Object.hasOwn(data, 'address') && data.address !== address) ||
                  (Array.isArray(data.items) && data.items.some(item => item && typeof item === 'object' &&
                    'address' in item && item.address !== address)))));
            },
          });
          if (remote) tools.set(name, withDescription(Object.hasOwn(paginatedReads, name) ? limitItems(remote, name) : remote, name));
        }
        cursor = page.nextCursor;
        if (cursor !== undefined) {
          if (cursors.has(cursor)) throw new Error('Repeated Onbloc tools cursor.');
          cursors.add(cursor);
        }
      } while (cursor !== undefined);
      if (signal.aborted) throw new Error('Onbloc discovery cancelled.');
      return tools;
    } catch (error) {
      signal.removeEventListener('abort', close);
      await end();
      throw error;
    }
  };
}

