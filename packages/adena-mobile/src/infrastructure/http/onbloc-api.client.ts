import { ActivityFilterKind } from '../../domain/activity';
import { HttpClient, HttpStatusError } from './http-client';

// Response contracts of the onbloc REST API (`network.apiUrl`).

export interface AccountAsset {
  address: string;
  amount: string;
  decimals: number;
  logoUrl: string | null;
  name: string;
  packagePath: string;
  symbol: string;
  tokenType: string;
  // Opaque "{pkg}.{symbol}.{seq}"; never use it as an identity.
  tokenId: string;
  // Registry key "{pkg}.{symbol}".
  tokenKey?: string;
}

export interface AccountGrc721Collection {
  tokenId: string;
  packagePath: string;
  name: string;
  symbol: string;
  tokenCount: number;
  ownedCount: number;
}

export interface AccountGrc721Item {
  tokenId: string;
  packagePath: string;
  nftId: string;
  name: string;
  symbol: string;
  ownerAddress: string;
  isOwned: boolean;
}

export interface ApiPage {
  cursor?: string | null;
  hasNext: boolean;
}

export interface TransactionHistoryItem {
  amountIn: { denom: string; value: string };
  amountOut: { denom: string; value: string };
  blockHeight: number;
  fee: { denom: string; value: string };
  func: { funcType: string; messageType: string; pkgPath: string }[];
  isGRC20Transfer: boolean;
  isGRC721Transfer: boolean;
  messageCount: number;
  successYn: boolean;
  timestamp: string;
  fromAddress: string;
  toAddress: string;
  txHash: string;
}

// `summary.actions` of the transaction detail; a GnoSwap swap is `{ tag: 'gnoswap', type: 'swap' }`
// with `amountIn` / `amountOut` assets.
export interface TransactionAction {
  tag?: string;
  realm?: string;
  type?: string;
  assets?: { assetType?: string; key?: string; value?: string }[];
}

export interface AssetPriceItem {
  assetId: string;
  provider: string;
  quoteCurrency: string;
  price: string;
  status: string;
  changeRateOneDay: number | null;
}

// Rows of the gnoscan list summaries (`/v1/stats/summary/*`).
export interface SummaryToken {
  // "{pkg}.{symbol}.{seq}".
  tokenId: string;
  packagePath: string;
  name: string;
  symbol: string;
  logoUrl: string | null;
}

export interface TokenSummary {
  mostActive: (SummaryToken & { transfers24h: number; deltaPct: number | null })[];
}

export interface NftCollectionSummary {
  justMinted: { tokenId: string; packagePath: string; collectionName: string; nftId: string; mintedAt: string }[];
  rising: { tokenId: string; packagePath: string; name: string; mints24h: number; newHolders24h: number; transfers24h: number }[];
}

export interface ListedToken {
  // Registry key "{pkg}.{symbol}".
  tokenId: string;
  path: string;
  name: string;
  symbol: string;
  decimals: number;
  logoUrl: string | null;
  createdAt: string;
  holders: number;
}

export interface TokenMeta {
  tokenId: string;
  path: string;
  name: string;
  symbol: string;
  decimals: number;
  logoUrl: string | null;
}

export interface CollectionItem {
  tokenId: string;
  packagePath: string;
  nftId: string;
  ownerAddress: string;
}

export type HistoryScope
  = | { kind: typeof ActivityFilterKind.ALL }
    | { kind: typeof ActivityFilterKind.NATIVE }
    | { kind: typeof ActivityFilterKind.GRC20; tokenKey: string };

// The API wraps payloads in `data`, sometimes twice.
const unwrap = <T>(body: unknown): T => {
  let value = body as { data?: unknown };

  for (let depth = 0; depth < 2 && value && typeof value === 'object' && 'data' in value; depth++) {
    value = value.data as { data?: unknown };
  }

  return value as T;
};

export class OnblocApiClient {
  constructor(private readonly http: HttpClient) {}

  private async get<T>(apiUrl: string, path: string): Promise<T> {
    return unwrap<T>(await this.http.request(`${apiUrl.replace(/\/+$/, '')}${path}`));
  }

  async getAccountAssets(apiUrl: string, address: string): Promise<AccountAsset[]> {
    const data = await this.get<{ assets?: AccountAsset[] }>(apiUrl, `/v1/accounts/${address}`);

    return data?.assets ?? [];
  }

  async getAccountCollections(apiUrl: string, address: string): Promise<AccountGrc721Collection[]> {
    const data = await this.get<{ items?: AccountGrc721Collection[] }>(apiUrl, `/v1/accounts/${address}/grc721-tokens`);

    return data?.items ?? [];
  }

  async getCollectionItems(apiUrl: string, address: string, collectionId: string, cursor?: string | null, limit = 100): Promise<{ items: AccountGrc721Item[]; page: ApiPage }> {
    const query = `?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const data = await this.get<{ items?: AccountGrc721Item[]; page?: ApiPage }>(
      apiUrl,
      `/v1/accounts/${address}/grc721-tokens/${encodeURIComponent(collectionId)}/items${query}`,
    );

    return { items: data?.items ?? [], page: data?.page ?? { hasNext: false } };
  }

  async getTransactions(apiUrl: string, address: string, scope: HistoryScope, cursor?: string | null): Promise<{ items: TransactionHistoryItem[]; page: ApiPage }> {
    const base = `/v1/accounts/${address}`;
    const path = scope.kind === ActivityFilterKind.ALL
      ? `${base}/transactions`
      : scope.kind === ActivityFilterKind.NATIVE
        ? `${base}/native-coin/transactions`
        : `${base}/grc20-token/${encodeURIComponent(scope.tokenKey)}/transactions`;
    const data = await this.get<{ items?: TransactionHistoryItem[]; page?: ApiPage }>(
      apiUrl,
      `${path}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    );

    return { items: data?.items ?? [], page: data?.page ?? { hasNext: false } };
  }

  async getTransactionActions(apiUrl: string, hash: string): Promise<TransactionAction[]> {
    const data = await this.get<{ summary?: { actions?: TransactionAction[] } }>(apiUrl, `/v1/transactions/${encodeURIComponent(hash)}`);

    return data?.summary?.actions ?? [];
  }

  async getTokenSummary(apiUrl: string): Promise<TokenSummary> {
    const data = await this.get<Partial<TokenSummary>>(apiUrl, '/v1/stats/summary/tokens');

    return { mostActive: data?.mostActive ?? [] };
  }

  async getNftCollectionSummary(apiUrl: string): Promise<NftCollectionSummary> {
    const data = await this.get<Partial<NftCollectionSummary>>(apiUrl, '/v1/stats/summary/nft-collections');

    return { justMinted: data?.justMinted ?? [], rising: data?.rising ?? [] };
  }

  async getNewestTokens(apiUrl: string, limit: number): Promise<ListedToken[]> {
    const data = await this.get<{ items?: ListedToken[] }>(apiUrl, `/v1/tokens?sort=createdAt&order=desc&limit=${limit}`);

    return data?.items ?? [];
  }

  // Gnoscan's token search: tokens whose name, symbol or realm path contain `keyword`.
  async searchTokens(apiUrl: string, keyword: string, limit: number): Promise<ListedToken[]> {
    const data = await this.get<{ items?: ListedToken[] }>(apiUrl, `/v1/tokens?keyword=${encodeURIComponent(keyword)}&limit=${limit}`);

    return data?.items ?? [];
  }

  // null when the API does not know the token.
  async getToken(apiUrl: string, tokenKey: string): Promise<TokenMeta | null> {
    try {
      return (await this.get<TokenMeta | null>(apiUrl, `/v1/tokens/${encodeURIComponent(tokenKey)}`)) ?? null;
    }
    catch (error) {
      if (error instanceof HttpStatusError && error.status === 404) {
        return null;
      }

      throw error;
    }
  }

  // Every item of a collection, newest first; `page` starts at 1.
  async getAllCollectionItems(apiUrl: string, collectionId: string, page: number, limit = 50): Promise<{ items: CollectionItem[]; hasNext: boolean }> {
    const data = await this.get<{ items?: CollectionItem[]; page?: ApiPage }>(
      apiUrl,
      `/v1/nft-collections/${encodeURIComponent(collectionId)}/items?limit=${limit}&page=${page}`,
    );

    return { items: data?.items ?? [], hasNext: data?.page?.hasNext ?? false };
  }

  async getPrices(apiUrl: string): Promise<AssetPriceItem[]> {
    const data = await this.get<{ items?: AssetPriceItem[] }>(apiUrl, '/v1/prices');

    return data?.items ?? [];
  }
}
