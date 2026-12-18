import { FavoriteRepository, Favorites } from '../repositories/favorite.repository';

export type FavoriteListener = () => void;

// Stars on tokens and NFT collections. Snapshots are cached per network so subscribers get a stable value until a change.
export class FavoriteService {
  private readonly listeners = new Set<FavoriteListener>();
  private readonly snapshots = new Map<string, Favorites>();

  constructor(private readonly repository: FavoriteRepository) {}

  get(networkId: string): Favorites {
    let snapshot = this.snapshots.get(networkId);

    if (!snapshot) {
      snapshot = this.repository.get(networkId);
      this.snapshots.set(networkId, snapshot);
    }

    return snapshot;
  }

  isTokenFavorite(networkId: string, tokenId: string): boolean {
    return this.get(networkId).tokens.includes(tokenId);
  }

  isCollectionFavorite(networkId: string, collectionId: string): boolean {
    return this.get(networkId).collections.includes(collectionId);
  }

  // Returns the new state: true when the token is now a favorite.
  toggleToken(networkId: string, tokenId: string): boolean {
    const current = this.repository.get(networkId);
    const favorite = !current.tokens.includes(tokenId);

    this.update(networkId, { ...current, tokens: toggled(current.tokens, tokenId) });
    return favorite;
  }

  toggleCollection(networkId: string, collectionId: string): boolean {
    const current = this.repository.get(networkId);
    const favorite = !current.collections.includes(collectionId);

    this.update(networkId, { ...current, collections: toggled(current.collections, collectionId) });
    return favorite;
  }

  // Forgets the cached snapshots after the stored data was wiped behind this service's back (factory reset).
  reset(): void {
    this.snapshots.clear();
    this.listeners.forEach(listener => listener());
  }

  subscribe(listener: FavoriteListener): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  private update(networkId: string, next: Favorites): void {
    this.repository.save(networkId, next);
    this.snapshots.set(networkId, next);
    this.listeners.forEach(listener => listener());
  }
}

// Newest favorites first, so the starred token shows at the head of the list.
const toggled = (ids: string[], id: string): string[] => (ids.includes(id) ? ids.filter(item => item !== id) : [id, ...ids]);
