// Network-wide highlights shown on the Search page before a query is typed.
export interface ExploreToken {
  // Registry key "{pkg}.{symbol}".
  id: string;
  packagePath: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  createdAt?: string;
  transfers24h?: number;
  deltaPct?: number | null;
}

export interface ExploreTokenHighlights {
  newlyAdded: ExploreToken[];
  mostActive: ExploreToken[];
}

export interface ExploreMint {
  // Collection id "{pkg}.{symbol}.{seq}".
  collectionId: string;
  packagePath: string;
  collectionName: string;
  nftId: string;
  mintedAt: string;
}

export interface ExploreCollection {
  collectionId: string;
  packagePath: string;
  name: string;
  mints24h: number;
  newHolders24h: number;
  transfers24h: number;
}

// An item of a collection the wallet may not hold; the owner comes from the API.
export interface ExploreNftItem {
  collectionId: string;
  packagePath: string;
  nftId: string;
  name: string;
  symbol: string;
  ownerAddress: string;
}

export interface ExploreNftHighlights {
  justMinted: ExploreMint[];
  rising: ExploreCollection[];
}
