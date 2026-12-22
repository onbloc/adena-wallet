export const APP_CONFIG = {
  deepLinkScheme: 'adena',
  // Request links are also taken from here (iOS universal link, Android app link).
  requestLinkOrigin: 'https://relay.adena.app',
  // Auto-lock after this much time idle or in the background.
  autoLockMs: 5 * 60 * 1000,
  // New wallets get 24 words; imports accept 12 or 24.
  mnemonicStrength: 256,
  dappRequestMaxBytes: 64 * 1024,
  // How long an answered dApp request is remembered at least; a transaction request cannot outlive it.
  dappRequestTtlMs: 24 * 60 * 60 * 1000,
  // How long reviewed dApp content must be on screen before it can be approved.
  dappApproveDelayMs: 1000,
  // A dApp request paying more than this in ugnot (1 GNOT) is pointed out.
  dappHighFeeUgnot: 1_000_000,
} as const;
