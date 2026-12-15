import { CurrencyCode, isCurrencyCode, isLanguageCode, isThemePreference, LanguageCode, ThemePreference } from '../domain/preferences';
import { DEFAULT_SWAP_SETTINGS, isValidDeadline, isValidSlippage } from '../domain/swap';
import { StorageKey } from '../migration/storage-keys';
import { KeyValueStore, readJson, writeJson } from '../storage/key-value-store';

export interface Preferences {
  biometricUnlockEnabled: boolean;
  // Biometrics before every send, swap and dApp signature.
  biometricTransactionsEnabled: boolean;
  hapticsEnabled: boolean;
  currency: CurrencyCode;
  language: LanguageCode;
  theme: ThemePreference;
  hideSmallBalances: boolean;
  hideUnknownTokens: boolean;
  // Swap slippage in percent; null is Auto.
  swapSlippage: number | null;
  swapDeadlineMinutes: number;
}

export const DEFAULT_PREFERENCES: Preferences = {
  biometricUnlockEnabled: false,
  biometricTransactionsEnabled: false,
  hapticsEnabled: true,
  currency: CurrencyCode.USD,
  language: LanguageCode.EN,
  theme: ThemePreference.SYSTEM,
  hideSmallBalances: true,
  hideUnknownTokens: true,
  swapSlippage: DEFAULT_SWAP_SETTINGS.slippage,
  swapDeadlineMinutes: DEFAULT_SWAP_SETTINGS.deadlineMinutes,
};

// Values no longer supported (or corrupt) fall back to the defaults.
// Topics replaced by the notification settings repository.
const LEGACY_KEYS = ['notifyTransactions', 'notifyDappRequests', 'notifySecurityAlerts'];

const sanitize = (stored: Partial<Preferences> | null | undefined): Preferences => {
  const merged = { ...DEFAULT_PREFERENCES, ...stored };

  LEGACY_KEYS.forEach(key => delete (merged as Record<string, unknown>)[key]);

  return {
    ...merged,
    currency: isCurrencyCode(merged.currency) ? merged.currency : DEFAULT_PREFERENCES.currency,
    language: isLanguageCode(merged.language) ? merged.language : DEFAULT_PREFERENCES.language,
    theme: isThemePreference(merged.theme) ? merged.theme : DEFAULT_PREFERENCES.theme,
    swapSlippage: merged.swapSlippage === null || isValidSlippage(merged.swapSlippage) ? merged.swapSlippage : DEFAULT_PREFERENCES.swapSlippage,
    swapDeadlineMinutes: isValidDeadline(merged.swapDeadlineMinutes) ? merged.swapDeadlineMinutes : DEFAULT_PREFERENCES.swapDeadlineMinutes,
  };
};

export interface PreferenceRepository {
  get(): Preferences;
  update(patch: Partial<Preferences>): Preferences;
  clear(): void;
}

export class StoragePreferenceRepository implements PreferenceRepository {
  constructor(private readonly store: KeyValueStore) {}

  get(): Preferences {
    return sanitize(readJson<Partial<Preferences>>(this.store, StorageKey.PREFERENCES));
  }

  update(patch: Partial<Preferences>): Preferences {
    const next = sanitize({ ...this.get(), ...patch });

    writeJson(this.store, StorageKey.PREFERENCES, next);
    return next;
  }

  clear(): void {
    this.store.remove(StorageKey.PREFERENCES);
  }
}
