import { Secp256k1, sha256 } from '@cosmjs/crypto';
import { Buffer } from 'buffer';

import { deriveKeyPair, KeyPair } from '../../src/crypto/key-pair';
import { mnemonicToSeed } from '../../src/crypto/mnemonic';
import {
  BluetoothPermission,
  BluetoothState,
  LedgerConnection,
  LedgerDevice,
  LedgerTransportFactory,
} from '../../src/infrastructure/ledger/ledger-transport';
import { TEST_MNEMONIC } from './test-container';

export interface FakeLedgerState {
  mnemonic: string;
  // App in front: 'Cosmos', another app, or 'BOLOS' (the dashboard).
  appName: string;
  locked: boolean;
  version: [number, number, number];
  testMode: boolean;
  // Status word the device answers a signature with instead of signing (e.g. 0x6985 rejected).
  signStatus?: number;
  // Holds the last signing APDU until `releaseSign` runs, like a user still reading the screen.
  holdSign: boolean;
  // Sign bytes the device signed.
  signed: Uint8Array[];
  // Every APDU header received: [cla, ins, p1, p2].
  apdus: number[][];
}

export const statusError = (statusCode: number): Error =>
  Object.assign(new Error(`Ledger device: UNKNOWN_ERROR (0x${statusCode.toString(16)})`), { name: 'TransportStatusError', statusCode });

const disconnectedError = (): Error => Object.assign(new Error('Ledger Device was disconnected'), { name: 'DisconnectedDevice' });

const indexOfPath = (path: Buffer): number => {
  const values = [0, 1, 2, 3, 4].map(position => path.readUInt32LE(position * 4));

  if (values[0] !== 0x8000002c || values[1] !== 0x80000076 || values[2] !== 0x80000000 || values[3] !== 0) {
    throw statusError(0x6a80);
  }

  return values[4];
};

// A Ledger running the Cosmos app over a seed: it derives keys and signs SHA-256 of the sign bytes like the device.
export const createFakeLedger = (overrides: Partial<FakeLedgerState> = {}) => {
  const state: FakeLedgerState = {
    mnemonic: TEST_MNEMONIC,
    appName: 'Cosmos',
    locked: false,
    version: [2, 35, 0],
    testMode: false,
    holdSign: false,
    signed: [],
    apdus: [],
    ...overrides,
  };
  let seed: Uint8Array | null = null;
  let seedOf = '';
  let chunks: Buffer[] = [];
  // The signature request the device is holding, if any.
  let held: { resolve: () => void; dropped: boolean } | null = null;

  const keyPairAt = async (index: number): Promise<KeyPair> => {
    if (!seed || seedOf !== state.mnemonic) {
      seed = await mnemonicToSeed(state.mnemonic);
      seedOf = state.mnemonic;
    }

    return deriveKeyPair(seed, index);
  };

  const ok = (payload: Uint8Array | number[]): Buffer => Buffer.concat([Buffer.from(payload as Uint8Array), Buffer.from([0x90, 0x00])]);

  const respond = async (cla: number, ins: number, p1: number, data: Buffer): Promise<Buffer> => {
    if (state.locked) {
      throw statusError(0x5515);
    }

    if (cla === 0xb0 && ins === 0x01) {
      const name = Buffer.from(state.appName, 'ascii');
      const version = Buffer.from(state.version.join('.'), 'ascii');

      return ok([1, name.length, ...name, version.length, ...version, 1, 0]);
    }

    if (cla !== 0x55 || state.appName !== 'Cosmos') {
      throw statusError(0x6e00);
    }

    if (ins === 0x00) {
      return ok([state.testMode ? 1 : 0, ...state.version, 0]);
    }

    if (ins === 0x04) {
      const hrpLength = data[0];
      const { publicKey } = await keyPairAt(indexOfPath(data.slice(1 + hrpLength)));

      return ok([...publicKey, ...Buffer.from('cosmos1fake', 'ascii')]);
    }

    if (ins === 0x02) {
      chunks = p1 === 0 ? [data] : [...chunks, data];

      if (p1 !== 2) {
        return ok([]);
      }

      const [path, ...message] = chunks;
      const signBytes = Buffer.concat(message);

      if (state.holdSign) {
        const hold = { resolve: (): void => undefined, dropped: false };

        await new Promise<void>((resolve) => {
          hold.resolve = resolve;
          held = hold;
        });

        // The link dropped while the user was still looking at the request: nothing is signed.
        if (hold.dropped) {
          throw disconnectedError();
        }
      }

      if (state.signStatus !== undefined) {
        throw statusError(state.signStatus);
      }

      const { privateKey } = await keyPairAt(indexOfPath(path));
      const signature = await Secp256k1.createSignature(sha256(signBytes), privateKey);

      state.signed.push(Uint8Array.from(signBytes));
      return ok(signature.toDer());
    }

    throw statusError(0x6d00);
  };

  const connect = (device: LedgerDevice): LedgerConnection & { drop: () => void; closed: () => boolean } => {
    const listeners = new Set<() => void>();
    let closed = false;
    const drop = (): void => {
      if (!closed) {
        closed = true;
        listeners.forEach(listener => listener());

        // A held signature ends with the link; the next request is answered at once.
        if (held) {
          const hold = held;

          held = null;
          hold.dropped = true;
          state.holdSign = false;
          hold.resolve();
        }
      }
    };

    return {
      device,
      async send(cla, ins, p1, p2, data = Buffer.alloc(0)) {
        if (closed) {
          throw disconnectedError();
        }

        state.apdus.push([cla, ins, p1, p2]);
        const response = await respond(cla, ins, p1, Buffer.from(data));

        if (closed) {
          throw disconnectedError();
        }

        return response;
      },
      onDisconnect(listener) {
        listeners.add(listener);
        return (): void => {
          listeners.delete(listener);
        };
      },
      async close() {
        drop();
      },
      drop,
      closed: () => closed,
    };
  };

  return {
    state,
    connect,
    keyPairAt,
    // Lets a held signature finish.
    releaseSign: (): void => {
      const hold = held;

      held = null;
      state.holdSign = false;
      hold?.resolve();
    },
    // Resolves once the device holds a signature request.
    whenSignHeld: async (): Promise<void> => {
      for (let attempt = 0; attempt < 200 && !held; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    },
  };
};

export type FakeLedger = ReturnType<typeof createFakeLedger>;

export const FAKE_DEVICE: LedgerDevice = { id: 'nano-x-1a2b', name: 'Nano X 1A2B' };

// Bluetooth around one fake Ledger; `control` changes the phone's state between steps.
export const createFakeLedgerTransport = (ledger: FakeLedger, devices: LedgerDevice[] = [FAKE_DEVICE]) => {
  const stateListeners = new Set<(state: BluetoothState) => void>();
  const control = {
    state: BluetoothState.POWERED_ON as BluetoothState,
    permission: BluetoothPermission.GRANTED as BluetoothPermission,
    devices,
    // Thrown by the next connect, e.g. a pairing failure.
    connectError: undefined as unknown,
    connects: 0,
    scans: 0,
    connections: [] as ReturnType<FakeLedger['connect']>[],
    // Holds the next connect, like a device still pairing, until `releaseConnect` runs.
    holdNextConnect: false,
    // False when a cancel reaches Bluetooth too late to stop the held connect.
    cancelStopsConnect: true,
    cancelledConnects: [] as string[],
  };
  let heldConnects: { deviceId: string; release: () => void; cancel: () => void }[] = [];
  const scanListeners = new Set<(device: LedgerDevice) => void>();

  const factory: LedgerTransportFactory = {
    getBluetoothState: async () => control.state,
    onBluetoothStateChange: (listener) => {
      stateListeners.add(listener);
      return (): void => {
        stateListeners.delete(listener);
      };
    },
    requestPermissions: async () => control.permission,
    scan: (onDevice) => {
      control.scans += 1;
      scanListeners.add(onDevice);
      const timer = setTimeout(() => control.devices.forEach(onDevice), 0);

      return (): void => {
        clearTimeout(timer);
        scanListeners.delete(onDevice);
      };
    },
    connect: async (deviceId) => {
      control.connects += 1;

      if (control.holdNextConnect) {
        control.holdNextConnect = false;
        await new Promise<void>((resolve, reject) => {
          heldConnects.push({ deviceId, release: resolve, cancel: () => reject(Object.assign(new Error('Operation was cancelled'), { name: 'BleError' })) });
        });
      }

      if (control.connectError !== undefined) {
        const error = control.connectError;

        control.connectError = undefined;
        throw error;
      }

      const device = control.devices.find(item => item.id === deviceId);

      if (!device) {
        throw Object.assign(new Error(`Cannot open device ${deviceId}`), { name: 'CantOpenDevice' });
      }

      const connection = ledger.connect(device);

      control.connections.push(connection);
      return connection;
    },
    cancelConnect: async (deviceId) => {
      control.cancelledConnects.push(deviceId);

      if (control.cancelStopsConnect) {
        heldConnects.filter(held => held.deviceId === deviceId).forEach(held => held.cancel());
        heldConnects = heldConnects.filter(held => held.deviceId !== deviceId);
      }
    },
  };

  return {
    factory,
    control,
    setState: (state: BluetoothState): void => {
      control.state = state;
      stateListeners.forEach(listener => listener(state));
    },
    // Scans still running.
    activeScans: (): number => scanListeners.size,
    // A Ledger comes in range and is reported to every running scan.
    announce: (device: LedgerDevice): void => {
      control.devices = [...control.devices, device];
      scanListeners.forEach(listener => listener(device));
    },
    // The open link drops, as when the Ledger goes out of range.
    dropLink: (): void => control.connections[control.connections.length - 1]?.drop(),
    // Resolves once a connect is held.
    whenConnectHeld: async (): Promise<void> => {
      for (let attempt = 0; attempt < 200 && heldConnects.length === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    },
    // Lets the held connects finish, then waits for the service to handle them.
    releaseConnect: async (): Promise<void> => {
      const held = heldConnects;

      heldConnects = [];
      held.forEach(item => item.release());
      await new Promise(resolve => setTimeout(resolve, 10));
    },
  };
};
