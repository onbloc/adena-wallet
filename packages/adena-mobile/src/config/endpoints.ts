// Remote data sources that are not tied to a single network.
export const REMOTE_RESOURCES = {
  // Curated token lists: {base}/gno-native/{networkId}.json, {base}/grc20/{networkId}.json.
  gnoTokenResourceBase: 'https://raw.githubusercontent.com/onbloc/gno-token-resource/main',
  // Push registration server; device registration is skipped while this is empty.
  notificationApiBase: '',
  // Relay for web dApps (wss://…, adena-push-service apps/relay); pairing QR codes are refused while this is empty.
  relayUrl: '',
} as const;

export const HTTP_TIMEOUT_MS = 15_000;

// Fallback explorer for networks without their own `linkUrl`.
export const DEFAULT_EXPLORER_URL = 'https://gnoscan.io';

// Public pages linked from Settings > Support.
export const ADENA_LINKS = {
  privacyPolicy: 'https://adena.app/privacy',
  termsOfService: 'https://adena.app/terms',
  help: 'https://docs.adena.app/resources/faq',
} as const;
