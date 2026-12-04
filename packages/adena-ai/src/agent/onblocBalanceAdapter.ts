import { z } from 'zod';
import { isCompletePage } from '../harness/mcp';
import type { BalanceAdapter, BalanceAsset, BalanceRequest, BalanceScope } from './balanceOperation';

const nativeTool = 'get_native_balance';
const tokensTool = 'get_token_balances';
const toolNames = [nativeTool, tokensTool] as const;
const units = z.string().regex(/^\d{1,78}$/);
const symbol = z.string().min(1).max(64).regex(/^[\p{L}\p{N}._-]+$/u);
const id = z.string().min(1).max(256).regex(/^[\p{L}\p{N}._:/-]+$/u);
const identity = z.object({ address: z.string(), network: z.string().optional() });
const native = identity.extend({ denom: z.literal('ugnot'), balance: units });
const entry = z.object({
  address: z.string().optional(),
  packagePath: id.optional(),
  tokenId: id.optional(),
  symbol,
  amount: units,
  decimals: z.number().int().min(0).max(255),
}).refine(item => item.packagePath !== undefined || item.tokenId !== undefined);
const tokens = identity.extend({ items: z.array(z.unknown()).max(500).nullable() });
const envelope = z.object({
  kind: z.literal('result'),
  value: z.object({ chainId: z.string(), untrustedData: z.unknown() }),
});

function sources(request: BalanceRequest): BalanceScope[] {
  if (request.kind === 'all') return ['native', 'tokens'];
  const { asset } = request;
  return (asset.kind === 'symbol' && asset.value.toUpperCase() === 'GNOT') ||
    (asset.kind === 'id' && asset.value === 'ugnot') ? ['native'] : ['tokens'];
}

/** Provider-specific normalization; policy and call accounting remain in run.dispatch. */
export const onblocBalanceAdapter: BalanceAdapter = {
  toolNames,
  async read(run, request) {
    const assets: BalanceAsset[] = [];
    const missing: BalanceScope[] = [];
    for (const scope of sources(request)) {
      if (run.signal.aborted) {
        missing.push(scope);
        continue;
      }
      const output = await run.dispatch({ name: scope === 'native' ? nativeTool : tokensTool, input: {} });
      const result = envelope.safeParse(output);
      if (!result.success || result.data.value.chainId !== run.context.chainId) {
        missing.push(scope);
        continue;
      }
      const data = result.data.value.untrustedData;
      const details = identity.safeParse(data);
      if (!details.success || details.data.address !== run.context.account ||
        (details.data.network !== undefined && details.data.network !== run.context.chainId)) {
        missing.push(scope);
        continue;
      }
      if (scope === 'native') {
        const parsed = native.safeParse(data);
        if (!parsed.success) {
          missing.push(scope);
          continue;
        }
        assets.push({ kind: 'native', assetId: parsed.data.denom, symbol: 'GNOT', amount: parsed.data.balance, decimals: 6 });
      } else {
        const parsed = tokens.safeParse(data);
        if (!parsed.success) {
          missing.push(scope);
          continue;
        }
        const rawItems = parsed.data.items ?? [];
        const items = rawItems.flatMap(raw => { const item = entry.safeParse(raw); return item.success ? [item.data] : []; });
        if (items.some(item => item.address !== undefined && item.address !== run.context.account)) {
          missing.push(scope);
          continue;
        }
        for (const item of items) {
          assets.push({ kind: 'token', assetId: (item.tokenId ?? item.packagePath)!, symbol: item.symbol, amount: item.amount, decimals: item.decimals });
        }
        // A dropped item means the portfolio is incomplete.
        if (items.length !== rawItems.length || !isCompletePage(data, rawItems.length)) missing.push(scope);
      }
    }
    return { assets, missing };
  },
};
