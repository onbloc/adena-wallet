// Key segment used while an id (account, token, collection) is not available yet.
export const NO_ID_KEY = 'none';

export const queryKeys = {
  all: ['adena'] as const,
  boot: () => [...queryKeys.all, 'boot'] as const,
  sessionBootstrap: () => [...queryKeys.all, 'session-bootstrap'] as const,
  walletStatus: () => [...queryKeys.all, 'wallet-status'] as const,
  biometric: () => [...queryKeys.all, 'biometric'] as const,
  cloudBackup: () => [...queryKeys.all, 'cloud-backup'] as const,
  cloudBackupAvailable: () => [...queryKeys.cloudBackup(), 'available'] as const,
  cloudBackupStatus: () => [...queryKeys.cloudBackup(), 'status'] as const,
  restorableBackups: (interactive: boolean) => [...queryKeys.cloudBackup(), 'restorable', interactive] as const,
  balances: () => [...queryKeys.all, 'balance'] as const,
  nativeBalance: (networkId: string, accountId: string) => [...queryKeys.balances(), 'native', networkId, accountId] as const,
  tokenBalances: (networkId: string, accountId: string, tokenIds: string[]) =>
    [...queryKeys.balances(), 'tokens', networkId, accountId, tokenIds.join(',')] as const,
  // Under balances() so a balance refresh after any transaction covers the swap screen too.
  swapBalances: (networkId: string, accountId: string, tokenIds: string[]) =>
    [...queryKeys.balances(), 'swap', networkId, accountId, tokenIds.join(',')] as const,
  swapTokens: (networkId: string) => [...queryKeys.all, 'swap-tokens', networkId] as const,
  swapQuote: (networkId: string, inputTokenId: string, outputTokenId: string, amountIn: string) =>
    [...queryKeys.all, 'swap-quote', networkId, inputTokenId, outputTokenId, amountIn] as const,
  transferFee: (networkId: string, accountId: string, tokenId: string, toAddress: string) =>
    [...queryKeys.all, 'transfer-fee', networkId, accountId, tokenId, toAddress] as const,
  tokenList: (networkId: string, accountId: string) => [...queryKeys.all, 'token-list', networkId, accountId] as const,
  tokenSearch: (networkId: string) => [...queryKeys.all, 'token-search', networkId] as const,
  tokenLookup: (networkId: string, tokenId: string) => [...queryKeys.all, 'token-lookup', networkId, tokenId] as const,
  prices: (networkId: string, tokenIds: string[]) => [...queryKeys.all, 'prices', networkId, tokenIds.join(',')] as const,
  nftCollections: (networkId: string, accountId: string) => [...queryKeys.all, 'nft-collections', networkId, accountId] as const,
  nftCollectionsOf: (networkId: string, address: string) => [...queryKeys.all, 'nft-collections-of', networkId, address] as const,
  nftItems: (networkId: string, accountId: string, collectionId: string) =>
    [...queryKeys.all, 'nft-items', networkId, accountId, collectionId] as const,
  nftCollectionLogos: (networkId: string) => [...queryKeys.all, 'nft-collection-logos', networkId] as const,
  nftUris: (networkId: string) => [...queryKeys.all, 'nft-uri', networkId] as const,
  nftUri: (networkId: string, packagePath: string, nftId: string) => [...queryKeys.nftUris(networkId), packagePath, nftId] as const,
  nftMetadata: (networkId: string, packagePath: string, nftId: string) =>
    [...queryKeys.all, 'nft-metadata', networkId, packagePath, nftId] as const,
  marketData: (networkId: string, tokenId: string, range: string) => [...queryKeys.all, 'market', networkId, tokenId, range] as const,
  tokenInfo: (networkId: string, tokenId: string) => [...queryKeys.all, 'token-info', networkId, tokenId] as const,
  exploreToken: (networkId: string, tokenId: string) => [...queryKeys.all, 'explore', 'token', networkId, tokenId] as const,
  collectionItems: (networkId: string, collectionId: string) => [...queryKeys.all, 'explore', 'collection-items', networkId, collectionId] as const,
  // Any address, e.g. a profile opened from Search; separate from the wallet's own account caches.
  addressHoldings: (networkId: string, address: string) => [...queryKeys.balances(), 'address', networkId, address] as const,
  addressNftCollections: (networkId: string, address: string) => [...queryKeys.all, 'address-nft-collections', networkId, address] as const,
  addressNftItems: (networkId: string, address: string, collectionId: string) =>
    [...queryKeys.all, 'address-nft-items', networkId, address, collectionId] as const,
  // View-only wallet input resolved to an address, keyed by the exact input so a late answer never applies to newer text.
  watchTarget: (networkId: string, input: string) => [...queryKeys.all, 'watch-target', networkId, input] as const,
  activitySwap: (networkId: string, hash: string) => [...queryKeys.all, 'activity-swap', networkId, hash] as const,
  addressActivities: (networkId: string, address: string) => [...queryKeys.all, 'address-activities', networkId, address] as const,
  activities: (networkId: string, accountId: string, filterKey: string) =>
    [...queryKeys.all, 'activities', networkId, accountId, filterKey] as const,
  aiHistory: (chainId: string, address: string, accountId: string, available: boolean) =>
    [...queryKeys.all, 'ai-history', chainId, address, accountId, available] as const,
};
