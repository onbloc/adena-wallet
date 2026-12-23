import { SecureKey } from '../security/secure-keys';
import { BiometryKind, SecureAccessPolicy, SecurePrompt, SecureStore } from '../security/secure-store';

export interface BiometricCredentialRepository {
  // True when saving already asks for biometrics (Android seals with a biometric-bound key).
  readonly promptsOnSave?: boolean;
  getBiometryKind(): Promise<BiometryKind | null>;
  hasCredential(): Promise<boolean>;
  // Without a prompt: a stored credential whose key can still be used.
  hasUsableCredential(): Promise<boolean>;
  saveCredential(password: string, prompt?: SecurePrompt): Promise<void>;
  // Only where saving prompts, and only for a value that is not secret on its own; reading it still prompts.
  saveCredentialWithoutPrompt?(value: string): Promise<void>;
  readCredential(prompt: SecurePrompt): Promise<string | null>;
  clear(): Promise<void>;
}

export class SecureBiometricCredentialRepository implements BiometricCredentialRepository {
  constructor(private readonly secureStore: SecureStore, private readonly key: SecureKey = SecureKey.BIOMETRIC_PASSWORD) {}

  getBiometryKind(): Promise<BiometryKind | null> {
    return this.secureStore.getBiometryKind();
  }

  hasCredential(): Promise<boolean> {
    return this.secureStore.hasItem(this.key);
  }

  // The Keychain offers no prompt-free validity check, so presence is all that is known here.
  hasUsableCredential(): Promise<boolean> {
    return this.hasCredential();
  }

  saveCredential(password: string, prompt?: SecurePrompt): Promise<void> {
    return this.secureStore.setItem(this.key, password, { policy: SecureAccessPolicy.BIOMETRIC, prompt });
  }

  readCredential(prompt: SecurePrompt): Promise<string | null> {
    return this.secureStore.getItem(this.key, { prompt });
  }

  clear(): Promise<void> {
    return this.secureStore.removeItem(this.key);
  }
}
