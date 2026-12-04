import { Account } from '../domain/account';
import { Network } from '../domain/network';
import { NftCollection, NftItem, NftMetadata, Page } from '../domain/nft';
import { TransactionDraft } from '../domain/transaction';
import { fetchNftMetadata } from '../infrastructure/http/nft-metadata-fetch';
import { ChainRegistry } from '../repositories/chain/chain-registry';
import { NftPreferenceRepository, NftPreferences } from '../repositories/nft-preference.repository';
import { ConcurrencyLimiter } from '../utils/concurrency-limiter';
import { MetadataFetcher, resolveArtwork } from '../utils/nft-artwork';
import { AccountService } from './account.service';

// A collection page can request a URI per item at once; bound the in-flight RPC lookups.
export const MAX_CONCURRENT_URI_LOOKUPS = 6;

export class NftService {
  // Token URIs are immutable per chain, so found ones are cached for the session.
  private readonly uriCache = new Map<string, Promise<string | null>>();
  private readonly lookups = new ConcurrencyLimiter(MAX_CONCURRENT_URI_LOOKUPS);

  constructor(
    private readonly chainRegistry: ChainRegistry,
    private readonly accountService: AccountService,
    private readonly preferenceRepository: NftPreferenceRepository,
    private readonly fetchMetadata: MetadataFetcher = fetchNftMetadata,
  ) {}

  isSupported(network: Network): boolean {
    return Boolean(network.apiUrl);
  }

  getCollections(account: Account, network: Network): Promise<NftCollection[]> {
    return this.getCollectionsOf(this.accountService.getAddress(account, network), network);
  }

  // Collections held by any address, e.g. one the assistant looked up.
  getCollectionsOf(address: string, network: Network): Promise<NftCollection[]> {
    return this.chainRegistry.nfts(network).getCollections(address, network);
  }

  getItems(account: Account, network: Network, collection: NftCollection, cursor?: string | null): Promise<Page<NftItem>> {
    return this.getItemsOf(this.accountService.getAddress(account, network), network, collection, cursor);
  }

  getItemsOf(address: string, network: Network, collection: NftCollection, cursor?: string | null): Promise<Page<NftItem>> {
    return this.chainRegistry.nfts(network).getItems(address, collection, network, cursor);
  }

  getCollectionLogos(network: Network): Promise<Record<string, string>> {
    return this.chainRegistry.nfts(network).getCollectionLogos(network);
  }

  getTokenUri(network: Network, packagePath: string, nftId: string): Promise<string | null> {
    const key = `${network.chainId}:${packagePath}:${nftId}`;
    let cached = this.uriCache.get(key);

    if (!cached) {
      cached = this.lookups.run(() => this.chainRegistry.nfts(network).getTokenUri(packagePath, nftId, network));
      // Neither a miss nor a failure is kept, so the next request asks the chain again.
      cached.then(uri => uri === null && this.uriCache.delete(key), () => this.uriCache.delete(key));
      this.uriCache.set(key, cached);
    }

    return cached;
  }

  // The image address to draw for a token: its TokenURI when that is an image, else the image named in the
  // metadata the TokenURI holds or points to. Null when there is none, so the caller can ask again later.
  async getArtwork(network: Network, packagePath: string, nftId: string): Promise<string | null> {
    const uri = await this.getTokenUri(network, packagePath, nftId);

    return uri === null ? null : resolveArtwork(uri, this.fetchMetadata);
  }

  getMetadata(network: Network, packagePath: string, nftId: string): Promise<NftMetadata | null> {
    return this.lookups.run(() => this.chainRegistry.nfts(network).getMetadata(packagePath, nftId, network));
  }

  getPreferences(account: Account, network: Network): NftPreferences {
    return this.preferenceRepository.get(account.id, network.id);
  }

  setHidden(account: Account, network: Network, packagePath: string, hidden: boolean): NftPreferences {
    const current = this.getPreferences(account, network);
    const next = {
      ...current,
      hidden: hidden ? [...new Set([...current.hidden, packagePath])] : current.hidden.filter(item => item !== packagePath),
    };

    this.preferenceRepository.save(account.id, network.id, next);
    return next;
  }

  setPinned(account: Account, network: Network, packagePath: string, pinned: boolean): NftPreferences {
    const current = this.getPreferences(account, network);
    const next = {
      ...current,
      pinned: pinned ? [packagePath, ...current.pinned.filter(item => item !== packagePath)] : current.pinned.filter(item => item !== packagePath),
    };

    this.preferenceRepository.save(account.id, network.id, next);
    return next;
  }

  // Visible collections with pinned ones first, in pin order.
  static arrange(collections: NftCollection[], preferences: NftPreferences): NftCollection[] {
    const visible = collections.filter(collection => !preferences.hidden.includes(collection.packagePath));
    const pinRank = (collection: NftCollection): number => {
      const index = preferences.pinned.indexOf(collection.packagePath);

      return index < 0 ? Number.MAX_SAFE_INTEGER : index;
    };

    return [...visible].sort((a, b) => pinRank(a) - pinRank(b) || a.name.localeCompare(b.name));
  }

  createTransferDraft(account: Account, network: Network, item: NftItem, toAddress: string, memo = ''): TransactionDraft {
    const fromAddress = this.accountService.getAddress(account, network);

    return {
      networkId: network.id,
      chainId: network.chainId,
      messages: this.chainRegistry.nfts(network).buildTransferMessages({
        network,
        fromAddress,
        toAddress,
        packagePath: item.packagePath,
        nftId: item.nftId,
      }),
      fee: { gasWanted: '0', gasFee: '' },
      memo,
    };
  }

  removeAccount(accountId: string): void {
    this.preferenceRepository.removeAccount(accountId);
  }
}
