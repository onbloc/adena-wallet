import { LedgerApduTransport } from '../../crypto/ledger/cosmos-ledger-app';

export const BluetoothState = {
  POWERED_ON: 'poweredOn',
  POWERED_OFF: 'poweredOff',
  UNAUTHORIZED: 'unauthorized',
  UNSUPPORTED: 'unsupported',
  // Still starting up (iOS reports this briefly), or resetting.
  UNKNOWN: 'unknown',
} as const;

export type BluetoothState = (typeof BluetoothState)[keyof typeof BluetoothState];

export const BluetoothPermission = {
  GRANTED: 'granted',
  DENIED: 'denied',
  // Denied for good: only the system settings can grant it now.
  BLOCKED: 'blocked',
} as const;

export type BluetoothPermission = (typeof BluetoothPermission)[keyof typeof BluetoothPermission];

export interface LedgerDevice {
  id: string;
  name: string;
}

// An open Bluetooth link to one device.
export interface LedgerConnection extends LedgerApduTransport {
  readonly device: LedgerDevice;
  // Called once when the link drops, whoever closed it.
  onDisconnect(listener: () => void): () => void;
  // Drops the link at once; a pending APDU then rejects.
  close(): Promise<void>;
}

// Platform Bluetooth access, injected so tests can drive a fake device.
export interface LedgerTransportFactory {
  getBluetoothState(): Promise<BluetoothState>;
  onBluetoothStateChange(listener: (state: BluetoothState) => void): () => void;
  requestPermissions(): Promise<BluetoothPermission>;
  // Reports each Ledger found nearby until the returned stop function runs.
  scan(onDevice: (device: LedgerDevice) => void, onError: (error: unknown) => void): () => void;
  // Pairs on first use (the OS shows the pairing prompt).
  connect(deviceId: string, timeoutMs: number): Promise<LedgerConnection>;
  // Stops a connect still in progress to the device (it then rejects), or drops the device's link.
  cancelConnect(deviceId: string): Promise<void>;
}
