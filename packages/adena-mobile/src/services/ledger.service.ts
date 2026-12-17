import { toBase64 } from '@cosmjs/encoding';

import {
  COSMOS_APP_NAME,
  getAppInfo,
  getCosmosAppVersion,
  getPublicKey,
  isSupportedCosmosAppVersion,
  outdatedCosmosAppError,
  signAminoBytes,
} from '../crypto/ledger/cosmos-ledger-app';
import { classifyLedgerError, LedgerError, LedgerErrorKind } from '../crypto/ledger/ledger-errors';
import { SignerKind, TransactionSigner } from '../crypto/signer';
import { KeyAccount } from '../domain/account';
import {
  BluetoothPermission,
  BluetoothState,
  LedgerConnection,
  LedgerDevice,
  LedgerTransportFactory,
} from '../infrastructure/ledger/ledger-transport';
import { SerialQueue } from '../utils/serial-queue';
import type { HardwareSignerSource } from './transaction.service';

export const LedgerPhase = {
  IDLE: 'idle',
  CONNECTING: 'connecting',
  // Waiting for the device to be unlocked and the Cosmos app opened.
  OPEN_APP: 'openApp',
  // The request is on the device screen.
  CONFIRM: 'confirm',
} as const;

export type LedgerPhase = (typeof LedgerPhase)[keyof typeof LedgerPhase];

// What a signing request is waiting for, for the "Confirm on your Ledger" sheet.
export interface LedgerActivity {
  phase: LedgerPhase;
  accountName?: string;
  // Set while OPEN_APP: the device answered that it is locked.
  locked?: boolean;
}

export interface LedgerAccountCandidate {
  hdIndex: number;
  // Base64 33-byte compressed key.
  publicKey: string;
}

export interface LedgerTiming {
  // Opening the link, pairing prompt included.
  connectMs: number;
  // Looking for a device to sign with when none is connected.
  scanMs: number;
  // Reads that need no approval on the device.
  readMs: number;
  // A whole signing request: unlocking, opening the app and approving on the device.
  signMs: number;
  // Waiting for the Cosmos app on the account picker.
  openAppMs: number;
  pollMs: number;
  // How long an unknown Bluetooth state may take to settle at startup.
  stateSettleMs: number;
}

export const DEFAULT_LEDGER_TIMING: LedgerTiming = {
  connectMs: 30_000,
  scanMs: 15_000,
  readMs: 20_000,
  signMs: 180_000,
  openAppMs: 120_000,
  pollMs: 1_000,
  stateSettleMs: 3_000,
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

const RECONNECT_AFTER: ReadonlySet<LedgerErrorKind> = new Set<LedgerErrorKind>([
  LedgerErrorKind.DISCONNECTED,
  LedgerErrorKind.PAIRING_REMOVED,
  LedgerErrorKind.TIMEOUT,
  LedgerErrorKind.ACCOUNT_MISMATCH,
]);

type AbortHandler = (error: LedgerError) => void;

// Cancels only the requests it was passed to, e.g. those of one screen.
export class LedgerCancelToken {
  private readonly listeners = new Set<() => void>();
  private done = false;

  get cancelled(): boolean {
    return this.done;
  }

  cancel(): void {
    if (this.done) {
      return;
    }

    this.done = true;
    this.listeners.forEach(listener => listener());
    this.listeners.clear();
  }

  onCancel(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }
}

// Every device exchange runs here one at a time: BLE carries one APDU at a time, and a second request would
// interleave with the first on the device. A cancelled or timed-out request settles at once and drops the link, so a
// late answer from the device never reaches a screen the user already left.
export class LedgerService implements HardwareSignerSource {
  private readonly queue = new SerialQueue();
  private connection: LedgerConnection | null = null;
  private lastDeviceId: string | null = null;
  // Devices with a connect still in flight; a settled request may leave one behind.
  private readonly connecting = new Set<{ deviceId: string }>();
  // Links still closing, by device: reopening one before its teardown would get the closing link back.
  private readonly closing = new Map<string, Promise<void>>();
  // Ends the nearby search a request is waiting on.
  private stopScan: (() => void) | null = null;
  private abortCurrent: AbortHandler | null = null;
  // Bumped by cancel(), so requests queued before it never start.
  private cancels = 0;
  private activity: LedgerActivity = { phase: LedgerPhase.IDLE };
  private readonly listeners = new Set<(activity: LedgerActivity) => void>();

  constructor(
    private readonly transports: LedgerTransportFactory | null,
    private readonly timing: LedgerTiming = DEFAULT_LEDGER_TIMING,
  ) {}

  // False where Bluetooth is not wired (the Android overlay, tests without a transport).
  get available(): boolean {
    return this.transports !== null;
  }

  get connectedDevice(): LedgerDevice | null {
    return this.connection?.device ?? null;
  }

  getActivity(): LedgerActivity {
    return this.activity;
  }

  onActivity(listener: (activity: LedgerActivity) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  onBluetoothStateChange(listener: (state: BluetoothState) => void): () => void {
    return this.transports ? this.transports.onBluetoothStateChange(listener) : (): void => undefined;
  }

  // Throws the LedgerError that keeps Ledger out of reach: no permission, Bluetooth off or missing.
  async assertBluetoothReady(): Promise<void> {
    const transports = this.requireTransports();
    const permission = await transports.requestPermissions();

    if (permission !== BluetoothPermission.GRANTED) {
      throw new LedgerError(LedgerErrorKind.PERMISSION_DENIED);
    }

    const state = await this.settledState(transports);

    if (state === BluetoothState.POWERED_OFF) {
      throw new LedgerError(LedgerErrorKind.BLUETOOTH_OFF);
    }

    if (state === BluetoothState.UNAUTHORIZED) {
      throw new LedgerError(LedgerErrorKind.PERMISSION_DENIED);
    }

    if (state === BluetoothState.UNSUPPORTED) {
      throw new LedgerError(LedgerErrorKind.BLUETOOTH_UNSUPPORTED);
    }
  }

  // Reports each Ledger nearby once; errors arrive classified.
  scan(onDevice: (device: LedgerDevice) => void, onError: (error: LedgerError) => void): () => void {
    const seen = new Set<string>();
    let stopped = false;
    const stop = this.requireTransports().scan(
      (device) => {
        if (!stopped && !seen.has(device.id)) {
          seen.add(device.id);
          onDevice(device);
        }
      },
      error => !stopped && onError(classifyLedgerError(error)),
    );

    return (): void => {
      stopped = true;
      stop();
    };
  }

  // Opens a link to the device the user picked, replacing any other.
  connect(device: LedgerDevice, token?: LedgerCancelToken): Promise<LedgerDevice> {
    return this.run(this.timing.connectMs, token, async (isCurrent) => {
      await this.assertBluetoothReady();
      // Settled while checking: the open link may be a newer request's by now.
      this.assertCurrent(isCurrent);

      if (this.connection?.device.id === device.id) {
        return this.connection.device;
      }

      await this.dropConnection();
      return (await this.open(device.id, isCurrent)).device;
    });
  }

  // Resolves once the Cosmos app is open; `onWaiting` reports a locked device or another app in front.
  waitForCosmosApp(onWaiting?: (state: { locked: boolean }) => void, token?: LedgerCancelToken): Promise<void> {
    return this.run(this.timing.openAppMs, token, async (isCurrent) => {
      await this.untilCosmosApp(this.requireConnection(), isCurrent, onWaiting);
    });
  }

  // Public keys at m/44'/118'/0'/0/{from..from+count-1}; reading them needs no approval on the device. With `device`,
  // the keys come from that Ledger: another request may have linked a different one since, so it is relinked first.
  loadAccounts(from: number, count: number, token?: LedgerCancelToken, device?: LedgerDevice): Promise<LedgerAccountCandidate[]> {
    return this.run(this.timing.readMs + (device ? this.timing.connectMs : 0), token, async (isCurrent) => {
      const connection = device ? await this.linkTo(device.id, isCurrent) : this.requireConnection();
      const candidates: LedgerAccountCandidate[] = [];

      for (let hdIndex = from; hdIndex < from + count && isCurrent(); hdIndex++) {
        candidates.push({ hdIndex, publicKey: toBase64(await getPublicKey(connection, hdIndex)) });
      }

      return candidates;
    });
  }

  createSigner(account: KeyAccount, publicKey: Uint8Array, deviceId?: string): TransactionSigner {
    const expected = toBase64(publicKey);

    return {
      kind: SignerKind.LEDGER,
      publicKey,
      signBytes: signBytes => this.sign({ hdIndex: account.hdIndex, publicKey: expected, accountName: account.name, deviceId }, signBytes),
    };
  }

  // Connects (to the account's device first), waits for the Cosmos app, checks the device holds the account's key,
  // then asks for approval. Nothing is signed unless every step passed.
  sign(request: { hdIndex: number; publicKey: string; accountName?: string; deviceId?: string }, signBytes: Uint8Array): Promise<Uint8Array> {
    const accountName = request.accountName;

    return this.run(this.timing.signMs, undefined, async (isCurrent) => {
      // A request that already settled (cancel, timeout) must not bring the sheet back.
      const report = (activity: LedgerActivity): void => {
        if (isCurrent()) {
          this.publish(activity);
        }
      };

      report({ phase: LedgerPhase.CONNECTING, accountName });
      await this.assertBluetoothReady();
      const connection = await this.ensureConnection(request.deviceId, isCurrent);

      report({ phase: LedgerPhase.OPEN_APP, accountName });
      await this.untilCosmosApp(connection, isCurrent, ({ locked }) => report({ phase: LedgerPhase.OPEN_APP, accountName, locked }));

      // Reading the key needs no approval, so a device with another seed is refused before the user is asked anything.
      if (toBase64(await getPublicKey(connection, request.hdIndex)) !== request.publicKey) {
        throw new LedgerError(LedgerErrorKind.ACCOUNT_MISMATCH);
      }

      this.assertCurrent(isCurrent);
      report({ phase: LedgerPhase.CONFIRM, accountName });
      return signAminoBytes(connection, request.hdIndex, signBytes);
    }, () => this.publish({ phase: LedgerPhase.IDLE }));
  }

  // Stops the running request (it rejects with Cancelled) and every one queued before this call.
  cancel(): void {
    this.cancels += 1;
    this.abortCurrent?.(new LedgerError(LedgerErrorKind.CANCELLED));
  }

  // Cancels anything running, then closes the link.
  async disconnect(): Promise<void> {
    this.cancel();
    await this.dropConnection();
  }

  private requireTransports(): LedgerTransportFactory {
    if (!this.transports) {
      throw new LedgerError(LedgerErrorKind.UNAVAILABLE);
    }

    return this.transports;
  }

  // The open link if it is `deviceId`'s, else a new one to it.
  private async linkTo(deviceId: string, isCurrent: () => boolean): Promise<LedgerConnection> {
    if (this.connection?.device.id === deviceId) {
      return this.connection;
    }

    await this.assertBluetoothReady();
    // Settled while checking: the open link may be a newer request's by now.
    this.assertCurrent(isCurrent);
    await this.dropConnection();
    return this.open(deviceId, isCurrent);
  }

  private requireConnection(): LedgerConnection {
    if (!this.connection) {
      throw new LedgerError(LedgerErrorKind.DISCONNECTED);
    }

    return this.connection;
  }

  private assertCurrent(isCurrent: () => boolean): void {
    if (!isCurrent()) {
      throw new LedgerError(LedgerErrorKind.CANCELLED);
    }
  }

  // iOS reports Unknown until its Bluetooth stack is up; give it a moment before judging.
  private async settledState(transports: LedgerTransportFactory): Promise<BluetoothState> {
    const state = await transports.getBluetoothState();

    if (state !== BluetoothState.UNKNOWN) {
      return state;
    }

    return new Promise<BluetoothState>((resolve) => {
      let stop: () => void = () => undefined;
      const timer = setTimeout(() => {
        stop();
        resolve(BluetoothState.UNKNOWN);
      }, this.timing.stateSettleMs);

      stop = transports.onBluetoothStateChange((next) => {
        if (next !== BluetoothState.UNKNOWN) {
          clearTimeout(timer);
          stop();
          resolve(next);
        }
      });
    });
  }

  private async open(deviceId: string, isCurrent: () => boolean): Promise<LedgerConnection> {
    await this.closing.get(deviceId);
    this.assertCurrent(isCurrent);
    const attempt = { deviceId };
    let connection: LedgerConnection;

    this.connecting.add(attempt);

    try {
      connection = await this.requireTransports().connect(deviceId, this.timing.connectMs);
    }
    finally {
      this.connecting.delete(attempt);
    }

    // The request settled (cancel, lock, timeout) while connecting: a newer request may own the link by now, so this
    // one is never adopted, and closed unless it is the same device link a newer request uses or is opening.
    if (!isCurrent()) {
      const inUse = this.connection?.device.id === deviceId || [...this.connecting].some(pending => pending.deviceId === deviceId);

      if (!inUse) {
        await this.closeLink(connection);
      }

      throw new LedgerError(LedgerErrorKind.CANCELLED);
    }

    this.connection = connection;
    this.lastDeviceId = deviceId;
    connection.onDisconnect(() => {
      if (this.connection === connection) {
        this.connection = null;
        // A request waiting on this link would otherwise wait for its timeout.
        this.abortCurrent?.(new LedgerError(LedgerErrorKind.DISCONNECTED));
      }
    });

    return connection;
  }

  // The open link if it is the account's device, else the account's device or the last one used, else the first
  // Ledger found nearby.
  private async ensureConnection(deviceId: string | undefined, isCurrent: () => boolean): Promise<LedgerConnection> {
    if (this.connection) {
      if (!deviceId || this.connection.device.id === deviceId) {
        return this.connection;
      }

      // Another Ledger is linked: try the account's own first; the last device stays next in line.
      this.assertCurrent(isCurrent);
      await this.dropConnection();
    }

    const known = [...new Set([deviceId, this.lastDeviceId].filter((id): id is string => Boolean(id)))];

    for (const id of known) {
      this.assertCurrent(isCurrent);

      try {
        return await this.open(id, isCurrent);
      }
      catch (error) {
        const classified = classifyLedgerError(error);

        // Only a device that is not around is worth looking for elsewhere.
        if (classified.kind !== LedgerErrorKind.NO_DEVICE && classified.kind !== LedgerErrorKind.DISCONNECTED && classified.kind !== LedgerErrorKind.TIMEOUT && classified.kind !== LedgerErrorKind.UNKNOWN) {
          throw classified;
        }
      }
    }

    this.assertCurrent(isCurrent);
    const device = await this.findDevice();

    return this.open(device.id, isCurrent);
  }

  // A cancel, timeout or dropped link ends the search (see `run`), so a Ledger found later is never connected.
  private findDevice(): Promise<LedgerDevice> {
    return new Promise<LedgerDevice>((resolve, reject) => {
      let done = false;
      let stop: (() => void) | undefined;
      const end = (settle: () => void): void => {
        if (done) {
          return;
        }

        done = true;
        clearTimeout(timer);
        stop?.();

        if (this.stopScan === cancel) {
          this.stopScan = null;
        }

        settle();
      };
      const cancel = (): void => end(() => reject(new LedgerError(LedgerErrorKind.CANCELLED)));

      this.stopScan = cancel;
      const timer = setTimeout(() => end(() => reject(new LedgerError(LedgerErrorKind.NO_DEVICE))), this.timing.scanMs);
      const stopScan = this.scan(device => end(() => resolve(device)), error => end(() => reject(error)));

      // The scan may report before handing back its stop function.
      if (done) {
        stopScan();
      }
      else {
        stop = stopScan;
      }
    });
  }

  private async untilCosmosApp(connection: LedgerConnection, isCurrent: () => boolean, onWaiting?: (state: { locked: boolean }) => void): Promise<void> {
    for (;;) {
      this.assertCurrent(isCurrent);
      let waiting: { locked: boolean };

      try {
        const { name } = await getAppInfo(connection);

        if (name === COSMOS_APP_NAME) {
          const version = await getCosmosAppVersion(connection);

          if (version.testMode) {
            throw new LedgerError(LedgerErrorKind.UNAVAILABLE, 'The Cosmos app on your Ledger is in test mode. Install the release version with Ledger Live.');
          }

          if (!isSupportedCosmosAppVersion(version)) {
            throw outdatedCosmosAppError(version);
          }

          return;
        }

        waiting = { locked: false };
      }
      catch (error) {
        const classified = classifyLedgerError(error);

        if (classified.kind !== LedgerErrorKind.DEVICE_LOCKED && classified.kind !== LedgerErrorKind.APP_NOT_OPEN) {
          throw classified;
        }

        waiting = { locked: classified.kind === LedgerErrorKind.DEVICE_LOCKED };
      }

      onWaiting?.(waiting);
      await sleep(this.timing.pollMs);
    }
  }

  private async dropConnection(): Promise<void> {
    const connection = this.connection;

    this.connection = null;

    if (connection) {
      await this.closeLink(connection);
    }
  }

  private closeLink(connection: LedgerConnection): Promise<void> {
    const deviceId = connection.device.id;
    const closed: Promise<void> = connection.close().catch(() => undefined).finally(() => {
      if (this.closing.get(deviceId) === closed) {
        this.closing.delete(deviceId);
      }
    });

    this.closing.set(deviceId, closed);
    return closed;
  }

  private cancelConnects(): void {
    const transports = this.transports;

    this.connecting.forEach(({ deviceId }) => void transports?.cancelConnect(deviceId).catch(() => undefined));
  }

  private publish(activity: LedgerActivity): void {
    this.activity = activity;
    this.listeners.forEach((listener) => {
      try {
        listener(activity);
      }
      catch {
        // A failing listener must not fail the request.
      }
    });
  }

  // Runs `task` on the queue with a deadline. Cancel, timeout and a dropped link settle the call at once and close the
  // link, so the device stops waiting too; whatever the task still resolves with afterwards is ignored.
  private run<T>(timeoutMs: number, token: LedgerCancelToken | undefined, task: (isCurrent: () => boolean) => Promise<T>, onSettled?: () => void): Promise<T> {
    const requested = this.cancels;

    return this.queue.run(() => new Promise<T>((resolve, reject) => {
      let settled = false;
      // Filled in below; `finish` may run before either is set.
      const pending: { timer?: ReturnType<typeof setTimeout>; stopListening?: () => void } = {};
      const finish = (settle: () => void): void => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(pending.timer);
        pending.stopListening?.();

        if (this.abortCurrent === abort) {
          this.abortCurrent = null;
        }

        onSettled?.();
        settle();
      };
      const abort: AbortHandler = (error) => {
        finish(() => reject(error));
        this.stopScan?.();
        this.cancelConnects();
        void this.dropConnection();
      };

      if (requested !== this.cancels || token?.cancelled) {
        finish(() => reject(new LedgerError(LedgerErrorKind.CANCELLED)));
        return;
      }

      this.abortCurrent = abort;
      pending.stopListening = token?.onCancel(() => abort(new LedgerError(LedgerErrorKind.CANCELLED)));
      pending.timer = setTimeout(() => abort(new LedgerError(LedgerErrorKind.TIMEOUT)), timeoutMs);

      task(() => !settled).then(
        value => finish(() => resolve(value)),
        (error: unknown) => {
          // Settled already (cancel, timeout): its link was dropped then, and the open one may be a newer request's.
          if (settled) {
            return;
          }

          const classified = classifyLedgerError(error);

          // A failed link is not reused, nor one to a Ledger with another seed; the next request reconnects,
          // trying the account's own device first.
          if (RECONNECT_AFTER.has(classified.kind)) {
            void this.dropConnection();
          }

          finish(() => reject(classified));
        },
      );
    }));
  }
}
