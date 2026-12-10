import { ConnectionState } from '../connection';
import { WalletProvider } from '../providers';
import { WalletConnectionEvent } from '../types';

export const mockConnectionManager = {
  connectWallet: vi.fn<() => Promise<void>>(),
  disconnectWallet: vi.fn<() => void>(),
  getConnectionState: vi.fn<() => ConnectionState>(),
  getWalletProvider: vi.fn<() => WalletProvider>(),
  on: vi.fn<(...args: [(event: WalletConnectionEvent) => void]) => void>(),
  off: vi.fn<(...args: [(event: WalletConnectionEvent) => void]) => void>(),
  connectAdenaWallet: vi.fn<() => Promise<void>>(),
  connectTM2Wallet: vi.fn<() => Promise<void>>(),
  triggerConnectionEvent: vi.fn<(...args: [WalletConnectionEvent]) => void>(),
};
