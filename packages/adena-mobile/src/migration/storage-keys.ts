// General (MMKV) storage keys. Values are JSON documents owned by one repository each.
export const StorageKey = {
  SCHEMA_VERSION: 'schema.version',
  ACCOUNTS: 'accounts',
  NETWORKS: 'networks',
  CONNECTED_APPS: 'connected-apps',
  PROCESSED_DAPP_REQUESTS: 'processed-dapp-requests',
  // User rejections, kept apart so they never take room from approved requests.
  PROCESSED_DAPP_REJECTIONS: 'processed-dapp-rejections',
  PREFERENCES: 'preferences',
  TOKEN_LISTS: 'token-lists',
  ADDRESS_BOOK: 'address-book',
  RECENT_RECIPIENTS: 'recent-recipients',
  NFT_PREFERENCES: 'nft-preferences',
  FAVORITES: 'favorites',
  PENDING_BROADCASTS: 'pending-broadcasts',
  RESET_PENDING: 'reset.pending',
  RESTORE_PENDING: 'restore.pending',
  CLOUD_BACKUP: 'cloud-backup',
  CLOUD_BACKUP_PENDING_WRITE: 'cloud-backup.pending-write',
  BACKUP_REQUIRED: 'backup.required',
  NOTIFICATIONS: 'notifications',
  RELAY: 'relay',
  DEEP_LINK_SESSIONS: 'deep-link-sessions',
} as const;

export type StorageKey = (typeof StorageKey)[keyof typeof StorageKey];

// One raw data URI per account (`account-photo.<accountId>`), kept out of the accounts document
// so listing accounts never parses image data.
export const ACCOUNT_PHOTO_KEY_PREFIX = 'account-photo.';
