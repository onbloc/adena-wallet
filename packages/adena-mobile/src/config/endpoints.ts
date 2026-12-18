import BUILD_ENV from './app-env.json';
import SERVERS from './servers.json';

export type AppEnv = keyof typeof SERVERS;

// scripts/select-server-env.mjs writes app-env.json for QA/RC uploads; unset means dev in debug builds, prd otherwise.
export const resolveAppEnv = (built: string, debug: boolean): AppEnv => {
  if (built === 'dev' || built === 'prd') {
    return built;
  }

  return debug ? 'dev' : 'prd';
};

export const APP_ENV: AppEnv = resolveAppEnv(BUILD_ENV.appEnv, __DEV__);

// Remote data sources that are not tied to a single network.
export const REMOTE_RESOURCES = {
  // Curated token lists: {base}/gno-native/{networkId}.json, {base}/grc20/{networkId}.json.
  gnoTokenResourceBase: 'https://raw.githubusercontent.com/onbloc/gno-token-resource/main',
  // Push registration server; device registration is skipped while this is empty.
  notificationApiBase: SERVERS[APP_ENV].notificationApiBase,
  // Relay for web dApps (wss://…, adena-push-service apps/relay); pairing QR codes are refused while this is empty.
  relayUrl: SERVERS[APP_ENV].relayUrl,
} as const;

export const HTTP_TIMEOUT_MS = 15_000;

// Fallback explorer for networks without their own `linkUrl`.
export const DEFAULT_EXPLORER_URL = 'https://gnoscan.io';

// Public pages linked from Settings > Support.
export const ADENA_LINKS = {
  privacyPolicy: 'https://adena.app/privacy',
  termsOfService: 'https://adena.app/terms',
  help: 'https://docs.adena.app/resources/faq',
  revealSeedPhrase: 'https://docs.adena.app/user-guide/sidebar-menu/settings/security-and-privacy/reveal-seed-phrase',
} as const;
