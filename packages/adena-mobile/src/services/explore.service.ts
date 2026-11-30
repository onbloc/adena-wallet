import { ExploreNftHighlights, ExploreTokenHighlights } from '../domain/explore';
import { ChainFamily, Network } from '../domain/network';
import { OnblocApiClient } from '../infrastructure/http/onbloc-api.client';
import { stripTokenSequence } from '../repositories/chain/gno/gno-token-key';

export const EXPLORE_ROW_LIMIT = 5;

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
