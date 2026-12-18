import { ExploreNftHighlights, ExploreNftItem, ExploreTokenHighlights } from '../domain/explore';
import { ChainFamily, Network } from '../domain/network';
import { NftCollection, Page } from '../domain/nft';
import { Token, TokenType } from '../domain/token';
import { OnblocApiClient } from '../infrastructure/http/onbloc-api.client';
import { stripTokenSequence } from '../repositories/chain/gno/gno-token-key';

export const EXPLORE_ROW_LIMIT = 5;
export const SEARCH_RESULT_LIMIT = 20;

// "{pkg}.{SYMBOL}.{seq}" → "SYMBOL"; "" when the id does not start with the package path.
const collectionSymbol = (collectionId: string, packagePath: string): string =>
  collectionId.startsWith(`${packagePath}.`) ? collectionId.slice(packagePath.length + 1).replace(/\.[^.]*$/, '') : '';

// A collection the wallet does not hold. Capabilities are unknown, so images get a best-effort attempt.
export const toExploreCollection = (collectionId: string, packagePath: string, name: string): NftCollection => ({
  id: collectionId,
  packagePath,
  name,
  symbol: collectionSymbol(collectionId, packagePath),
  ownedCount: 0,
  supportsTokenUri: true,
  supportsMetadata: true,
});

// Gnoscan's token and NFT list summaries, served by the onbloc API of Gno networks.
export class ExploreService {
  constructor(private readonly api: OnblocApiClient) {}

  isSupported(network: Network): boolean {
    return network.family === ChainFamily.GNO && Boolean(network.apiUrl);
  }

  async getTokenHighlights(network: Network): Promise<ExploreTokenHighlights> {
    const apiUrl = network.apiUrl as string;
    const [newest, summary] = await Promise.all([
      this.api.getNewestTokens(apiUrl, EXPLORE_ROW_LIMIT),
      this.api.getTokenSummary(apiUrl),
    ]);

    return {
      newlyAdded: newest.map(token => ({
        id: stripTokenSequence(token.tokenId),
        packagePath: token.path,
        name: token.name,
        symbol: token.symbol,
        imageUrl: token.logoUrl ?? undefined,
        createdAt: token.createdAt,
      })),
      mostActive: summary.mostActive.map(token => ({
        id: stripTokenSequence(token.tokenId),
        packagePath: token.packagePath,
        name: token.name,
        symbol: token.symbol,
        imageUrl: token.logoUrl ?? undefined,
        transfers24h: token.transfers24h,
        deltaPct: token.deltaPct,
      })),
    };
  }

  // Gnoscan search over every GRC20 token of the network, beyond the curated registry.
  async searchTokens(network: Network, keyword: string, limit = SEARCH_RESULT_LIMIT): Promise<Token[]> {
    const items = await this.api.searchTokens(network.apiUrl as string, keyword, limit);

    return items.map(item => ({
      id: stripTokenSequence(item.tokenId),
      networkId: network.id,
      family: ChainFamily.GNO,
      type: TokenType.GRC20,
      name: item.name,
      symbol: item.symbol,
      decimals: item.decimals,
      pkgPath: item.path,
      imageUrl: item.logoUrl ?? undefined,
      isNative: false,
    }));
  }

  // Token metadata from the API, for tokens the wallet does not list; null when the API does not know it.
  async getToken(network: Network, tokenId: string): Promise<Token | null> {
    const meta = await this.api.getToken(network.apiUrl as string, tokenId);

    return meta && {
      id: stripTokenSequence(meta.tokenId),
      networkId: network.id,
      family: ChainFamily.GNO,
      type: TokenType.GRC20,
      name: meta.name,
      symbol: meta.symbol,
      decimals: meta.decimals,
      pkgPath: meta.path,
      imageUrl: meta.logoUrl ?? undefined,
      isNative: false,
    };
  }

  // The cursor is the next 1-based page number.
  async getCollectionItems(network: Network, collection: NftCollection, cursor?: string | null): Promise<Page<ExploreNftItem>> {
    const page = cursor ? Number(cursor) : 1;
    const { items, hasNext } = await this.api.getAllCollectionItems(network.apiUrl as string, collection.id, page);

    return {
      items: items.map(item => ({
        collectionId: item.tokenId,
        packagePath: item.packagePath,
        nftId: item.nftId,
        name: collection.name,
        symbol: collection.symbol,
        ownerAddress: item.ownerAddress,
      })),
      cursor: hasNext ? String(page + 1) : null,
      hasNext,
    };
  }

  async getNftHighlights(network: Network): Promise<ExploreNftHighlights> {
    const { justMinted, rising } = await this.api.getNftCollectionSummary(network.apiUrl as string);

    return {
      justMinted: justMinted.map(mint => ({
        collectionId: mint.tokenId,
        packagePath: mint.packagePath,
        collectionName: mint.collectionName,
        nftId: mint.nftId,
        mintedAt: mint.mintedAt,
      })),
      rising: rising.map(collection => ({
        collectionId: collection.tokenId,
        packagePath: collection.packagePath,
        name: collection.name,
        mints24h: collection.mints24h,
        newHolders24h: collection.newHolders24h,
        transfers24h: collection.transfers24h,
      })),
    };
  }
}
