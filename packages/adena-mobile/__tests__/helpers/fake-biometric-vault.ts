import { BIOMETRIC_VAULT_ERROR, Spec } from '../../src/native/NativeAdenaBiometricVault';

const vaultError = (code: string): Error => Object.assign(new Error(code), { code });

export interface FakeBiometricVault extends jest.Mocked<Spec> {
  // Like a new enrollment: every existing key stays stored but fails its next use.
  invalidateAll(): void;
  // Like a Keystore entry lost on its own, with the ciphertext still stored.
  dropKey(alias: string): void;
}

// Keeps keys per alias like the Android Keystore; each seal/unseal stands for one biometric prompt.
export const createFakeBiometricVault = (): FakeBiometricVault => {
  const keys = new Map<string, 'valid' | 'invalidated'>();

  return {
    seal: jest.fn(async (alias: string, plaintext: string) => {
      keys.set(alias, 'valid');
      return `sealed(${plaintext})`;
    }),
    sealWithoutPrompt: jest.fn(async (alias: string, plaintext: string) => {
      keys.set(alias, 'valid');
      return `sealed(${plaintext})`;
    }),
    unseal: jest.fn(async (alias: string, sealed: string) => {
      if (keys.get(alias) !== 'valid') {
        keys.delete(alias);
        throw vaultError(BIOMETRIC_VAULT_ERROR.KEY_INVALIDATED);
      }

      return sealed.replace(/^sealed\((.*)\)$/, '$1');
    }),
    isKeyValid: jest.fn(async (alias: string) => keys.get(alias) === 'valid'),
    deleteKey: jest.fn(async (alias: string) => {
      keys.delete(alias);
    }),
    invalidateAll: () => keys.forEach((_state, alias) => keys.set(alias, 'invalidated')),
    dropKey: (alias: string) => keys.delete(alias),
  } as unknown as FakeBiometricVault;
};
