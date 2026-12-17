import BleTransport from '@ledgerhq/react-native-hw-transport-ble';
import { Buffer } from 'buffer';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, State } from 'react-native-ble-plx';

import { LedgerError, LedgerErrorKind } from '../../crypto/ledger/ledger-errors';
import { BluetoothPermission, BluetoothState, LedgerConnection, LedgerDevice, LedgerTransportFactory } from './ledger-transport';

const toBluetoothState = (state: string): BluetoothState => {
  switch (state) {
    case State.PoweredOn:
      return BluetoothState.POWERED_ON;
    case State.PoweredOff:
      return BluetoothState.POWERED_OFF;
    case State.Unauthorized:
      return BluetoothState.UNAUTHORIZED;
    case State.Unsupported:
      return BluetoothState.UNSUPPORTED;
    default:
      return BluetoothState.UNKNOWN;
  }
};

// ble-plx keeps one shared manager; creating it is what asks iOS for Bluetooth access, so it is made on first use.
const manager = (): BleManager => new BleManager();

// HwTransportError types the scan reports when Android location is off or not allowed (Android 11 and below).
const scanErrorOf = (error: unknown): unknown => {
  const type = (error as { type?: unknown } | null)?.type;

  if (type === 'LocationServicesDisabled') {
    return new LedgerError(LedgerErrorKind.PERMISSION_DENIED, 'Turn on Location to find your Ledger over Bluetooth.', { cause: error });
  }

  if (type === 'LocationServicesUnauthorized') {
    return new LedgerError(LedgerErrorKind.PERMISSION_DENIED, undefined, { cause: error });
  }

  return error;
};

const requestAndroidPermissions = async (): Promise<BluetoothPermission> => {
  const permissions = Number(Platform.Version) >= 31
    ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const results = Object.values(await PermissionsAndroid.requestMultiple(permissions));

  if (results.every(result => result === PermissionsAndroid.RESULTS.GRANTED)) {
    return BluetoothPermission.GRANTED;
  }

  return results.some(result => result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) ? BluetoothPermission.BLOCKED : BluetoothPermission.DENIED;
};

// Upper bound on waiting for the native disconnect event after a close.
const CLOSE_SETTLE_MS = 3_000;

// Closed links whose disconnect event has not arrived, by device: until it does, the SDK hands back the closing link.
const teardowns = new Map<string, Promise<void>>();

// Connects still waiting on such a teardown, by device; cancelConnect stops them before they open anything.
const waitingConnects = new Map<string, Set<() => void>>();

const settlesWithin = (promise: Promise<void>, ms: number): Promise<boolean> => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), ms);

  void promise.then(() => {
    clearTimeout(timer);
    resolve(true);
  });
});

class BleLedgerConnection implements LedgerConnection {
  private closing: Promise<void> | null = null;

  constructor(private readonly transport: BleTransport, readonly device: LedgerDevice) {}

  send(cla: number, ins: number, p1: number, p2: number, data?: Buffer, statusList?: number[]): Promise<Buffer> {
    // hw-transport types its Buffer as Node's; at runtime both are the polyfilled `buffer` package.
    return this.transport.send(cla, ins, p1, p2, data as never, statusList) as unknown as Promise<Buffer>;
  }

  onDisconnect(listener: () => void): () => void {
    const handler = (): void => listener();

    this.transport.on('disconnect', handler);
    return (): void => {
      this.transport.off('disconnect', handler);
    };
  }

  // transport.close() only queues the disconnect; cancelling needs the link down now.
  close(): Promise<void> {
    this.closing ??= this.teardown();
    return this.closing;
  }

  // The SDK hands out this cached transport until its disconnect event clears it. Closing waits a bounded time for the
  // event; a later one still clears the device from `teardowns`, which a reopen checks.
  private async teardown(): Promise<void> {
    const deviceId = this.device.id;

    if (this.transport.isConnected) {
      const disconnected: Promise<void> = new Promise<void>((resolve) => {
        const done = (): void => {
          this.transport.off('disconnect', done);
          resolve();
        };

        this.transport.on('disconnect', done);
      }).then(() => {
        if (teardowns.get(deviceId) === disconnected) {
          teardowns.delete(deviceId);
        }
      });

      teardowns.set(deviceId, disconnected);
    }

    await BleTransport.disconnectDevice(deviceId).catch(() => undefined);
    await settlesWithin(teardowns.get(deviceId) ?? Promise.resolve(), CLOSE_SETTLE_MS);
  }
}

export const bleLedgerTransportFactory: LedgerTransportFactory = {
  async getBluetoothState() {
    return toBluetoothState(await manager().state());
  },

  onBluetoothStateChange(listener) {
    const subscription = manager().onStateChange(state => listener(toBluetoothState(state)), true);

    return (): void => subscription.remove();
  },

  // iOS asks on first use of the manager and reports a refusal as the Unauthorized state.
  async requestPermissions() {
    return Platform.OS === 'android' ? requestAndroidPermissions() : BluetoothPermission.GRANTED;
  },

  scan(onDevice, onError) {
    const subscription = BleTransport.listen({
      next: (event: { type: string; descriptor?: { id: string; localName?: string | null; name?: string | null } }) => {
        if (event.type === 'add' && event.descriptor) {
          onDevice({ id: event.descriptor.id, name: event.descriptor.localName || event.descriptor.name || 'Ledger' });
        }
      },
      error: (error: unknown) => onError(scanErrorOf(error)),
      complete: () => undefined,
    });

    return (): void => subscription.unsubscribe();
  },

  async connect(deviceId, timeoutMs) {
    const teardown = teardowns.get(deviceId);

    // An unconfirmed teardown would hand back the closing link: ask again, and fail recoverably if it is still pending.
    if (teardown) {
      let cancelled = false;
      let stopWaiting: () => void = () => undefined;
      const cancel = (): void => {
        cancelled = true;
        stopWaiting();
      };
      const waiting = waitingConnects.get(deviceId) ?? new Set<() => void>();

      waitingConnects.set(deviceId, waiting.add(cancel));

      try {
        const stopped = new Promise<void>((resolve) => {
          stopWaiting = resolve;
        });

        await BleTransport.disconnectDevice(deviceId).catch(() => undefined);
        const settled = await settlesWithin(Promise.race([teardown, stopped]), CLOSE_SETTLE_MS);

        // Checked last, right before opening: a cancel during the wait must not start a connection.
        if (cancelled) {
          throw new LedgerError(LedgerErrorKind.CANCELLED);
        }

        if (!settled) {
          throw new LedgerError(LedgerErrorKind.BUSY, 'Your Ledger is still disconnecting. Try again in a moment.');
        }
      }
      finally {
        waiting.delete(cancel);

        if (waiting.size === 0 && waitingConnects.get(deviceId) === waiting) {
          waitingConnects.delete(deviceId);
        }
      }
    }

    const transport = await BleTransport.open(deviceId, timeoutMs);
    const name = transport.device?.localName || transport.device?.name || 'Ledger';

    return new BleLedgerConnection(transport, { id: deviceId, name });
  },

  async cancelConnect(deviceId) {
    waitingConnects.get(deviceId)?.forEach(cancel => cancel());
    await BleTransport.disconnectDevice(deviceId).catch(() => undefined);
  },
};
