// Registry of every item kept in the platform keychain/keystore.
export const SecureKey = {
  // Password-encrypted mnemonic vault (primary copy).
  VAULT: 'vault',
  // Copy written before the primary, so a vault update never leaves zero complete copies.
  VAULT_STAGING: 'vault-staging',
  // Wallet password guarded by biometric access control.
  BIOMETRIC_PASSWORD: 'biometric-password',
  AI_SESSION_KEY: 'ai-session-key',
  // Random token guarded by biometric access control; reading it is the transaction biometric check.
  TRANSACTION_BIOMETRIC: 'transaction-biometric',
  // Encryption key for the general MMKV storage.
  STORAGE_ENCRYPTION_KEY: 'storage-encryption-key',
  // Failed password attempts and back-off deadline, shared by every password prompt.
  PASSWORD_ATTEMPTS: 'password-attempts',
  // Failed cloud backup password attempts during restore; survives a factory reset.
  BACKUP_PASSWORD_ATTEMPTS: 'backup-password-attempts',
  // Schema version of secure items, used by secure migrations.
  SECURE_SCHEMA_VERSION: 'secure-schema-version',
} as const;

export type SecureKey = (typeof SecureKey)[keyof typeof SecureKey];
