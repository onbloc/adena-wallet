import { create } from 'zustand';

import { BackupContent } from '../security/backup-codec';
import type { LedgerAccountsInput } from '../services/wallet.service';

interface OnboardingState {
  // Kept in memory only for the few screens of the onboarding flow.
  mnemonic: string | null;
  // Decrypted cloud backup waiting for a new wallet password; dropped as soon as the flow ends.
  restoreBackup: BackupContent | null;
  // Keyrings of the backup picked for the restore; null restores all of them.
  restoreKeyringIds: string[] | null;
  // Ledger accounts picked to start a wallet without a recovery phrase.
  ledger: LedgerAccountsInput | null;
  // HD indexes picked on the import account list; null creates only the first account.
  hdIndexes: number[] | null;
  // Cloud backup password chosen before the wallet exists; the backup is written once it is created.
  backupPassword: string | null;
  // Biometrics for transactions, picked on the protect step; turned on when the wallet is created.
  // App access does not depend on it.
  protectTransactions: boolean;
  // The user already holds the phrase (wrote it down, or imported it); otherwise Home keeps asking for a backup.
  phraseSaved: boolean;
  setMnemonic: (mnemonic: string | null) => void;
  setRestoreBackup: (backup: BackupContent | null) => void;
  setLedger: (ledger: LedgerAccountsInput | null) => void;
  setRestoreKeyringIds: (keyringIds: string[] | null) => void;
  setHdIndexes: (hdIndexes: number[] | null) => void;
  setBackupPassword: (backupPassword: string | null) => void;
  setProtectTransactions: (protectTransactions: boolean) => void;
  setPhraseSaved: (phraseSaved: boolean) => void;
  clear: () => void;
}

const EMPTY = { mnemonic: null, restoreBackup: null, ledger: null, restoreKeyringIds: null, hdIndexes: null, backupPassword: null, protectTransactions: false, phraseSaved: false };

export const useOnboardingStore = create<OnboardingState>(set => ({
  ...EMPTY,
  // A new phrase or backup starts a new flow, so the choices made for the previous one are dropped.
  setMnemonic: (mnemonic): void => set({ ...EMPTY, mnemonic }),
  setRestoreBackup: (restoreBackup): void => set({ ...EMPTY, restoreBackup }),
  setLedger: (ledger): void => set({ ...EMPTY, ledger }),
  setRestoreKeyringIds: (restoreKeyringIds): void => set({ restoreKeyringIds }),
  setHdIndexes: (hdIndexes): void => set({ hdIndexes }),
  setBackupPassword: (backupPassword): void => set({ backupPassword }),
  setProtectTransactions: (protectTransactions): void => set({ protectTransactions }),
  setPhraseSaved: (phraseSaved): void => set({ phraseSaved }),
  clear: (): void => set(EMPTY),
}));
