import { Secp256k1, Secp256k1Signature, sha256 } from '@cosmjs/crypto';
import { toBase64, toHex } from '@cosmjs/encoding';

import { LedgerError, LedgerErrorKind } from '../../../src/crypto/ledger/ledger-errors';
import { BluetoothPermission, BluetoothState } from '../../../src/infrastructure/ledger/ledger-transport';
import { LedgerActivity, LedgerCancelToken, LedgerPhase, LedgerService } from '../../../src/services/ledger.service';
import { createFakeLedger, createFakeLedgerTransport, FAKE_DEVICE, statusError } from '../../helpers/fake-ledger';
import { TEST_LEDGER_TIMING } from '../../helpers/test-container';

const SIGN_BYTES = new TextEncoder().encode('{"account_number":"7","chain_id":"test","fee":{"amount":[{"amount":"1","denom":"ugnot"}],"gas":"1"},"memo":"","msgs":[],"sequence":"3"}');
const SIGN_INS = 0x02;

const setup = async (options: Parameters<typeof createFakeLedger>[0] = {}, timing = TEST_LEDGER_TIMING) => {
  const ledger = createFakeLedger(options);
  const bluetooth = createFakeLedgerTransport(ledger);
  const service = new LedgerService(bluetooth.factory, timing);
  const key = await ledger.keyPairAt(0);
  const activity: LedgerActivity[] = [];

  service.onActivity(item => activity.push(item));

  return { ledger, bluetooth, service, key, activity, request: { hdIndex: 0, publicKey: toBase64(key.publicKey), accountName: 'Ledger 1', deviceId: FAKE_DEVICE.id } };
};

const kindOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  const error = await promise.then(() => undefined, (caught: unknown) => caught);

  return error instanceof LedgerError ? error.kind : String(error);
};

const signRequests = (apdus: number[][]): number => apdus.filter(([cla, ins]) => cla === 0x55 && ins === SIGN_INS).length;

describe('LedgerService', () => {
  describe('sign', () => {
    it('connects to the account\'s device, checks its key and returns the software signature for the same key', async () => {
      const { service, ledger, bluetooth, key, request, activity } = await setup();
      const signature = await service.sign(request, SIGN_BYTES);
      const software = await Secp256k1.createSignature(sha256(SIGN_BYTES), key.privateKey);

      expect(toHex(signature)).toBe(toHex(new Uint8Array([...software.r(32), ...software.s(32)])));
      expect(await Secp256k1.verifySignature(Secp256k1Signature.fromFixedLength(signature), sha256(SIGN_BYTES), key.publicKey)).toBe(true);
      expect(ledger.state.signed.map(bytes => toHex(bytes))).toEqual([toHex(SIGN_BYTES)]);
      expect(bluetooth.control.connects).toBe(1);
      expect(bluetooth.control.scans).toBe(0);
      expect(activity.map(item => item.phase)).toEqual([LedgerPhase.CONNECTING, LedgerPhase.OPEN_APP, LedgerPhase.CONFIRM, LedgerPhase.IDLE]);
      expect(service.getActivity().phase).toBe(LedgerPhase.IDLE);
    });

    it('reuses the open link for the next signature', async () => {
      const { service, bluetooth, request } = await setup();

      await service.sign(request, SIGN_BYTES);
      await service.sign(request, SIGN_BYTES);
      expect(bluetooth.control.connects).toBe(1);
    });

    it('refuses a device holding another seed before asking for approval', async () => {
      const { service, ledger, request } = await setup();

      // The account was added from the test seed; the device now holds another one.
      ledger.state.mnemonic = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
      expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(LedgerErrorKind.ACCOUNT_MISMATCH);
      expect(signRequests(ledger.state.apdus)).toBe(0);
    });

    it.each<[number, LedgerErrorKind, string]>([
      [0x6985, LedgerErrorKind.USER_REJECTED, 'USER_REJECTED'],
      [0x6986, LedgerErrorKind.USER_REJECTED, 'USER_REJECTED'],
      [0x6984, LedgerErrorKind.DATA_REJECTED, 'LEDGER_ERROR'],
      [0x6988, LedgerErrorKind.DATA_REJECTED, 'LEDGER_ERROR'],
    ])('reports status 0x%s from the device as %s', async (status, kind, code) => {
      const { service, request, activity } = await setup({ signStatus: status });
      const error = await service.sign(request, SIGN_BYTES).catch((caught: unknown) => caught);

      expect(error).toMatchObject({ kind, code });
      expect(activity[activity.length - 1].phase).toBe(LedgerPhase.IDLE);
    });

    it('waits for the device to be unlocked and the Cosmos app opened', async () => {
      const { service, ledger, request, activity } = await setup({ locked: true, appName: 'BOLOS' });
      const signing = service.sign(request, SIGN_BYTES);

      await new Promise(resolve => setTimeout(resolve, 30));
      expect(activity.some(item => item.phase === LedgerPhase.OPEN_APP && item.locked)).toBe(true);
      ledger.state.locked = false;
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(activity[activity.length - 1]).toMatchObject({ phase: LedgerPhase.OPEN_APP, locked: false });
      ledger.state.appName = 'Cosmos';

      await expect(signing).resolves.toHaveLength(64);
    });

    it('times out when the Cosmos app is never opened, with nothing signed', async () => {
      const { service, ledger, request } = await setup({ appName: 'Bitcoin' }, { ...TEST_LEDGER_TIMING, signMs: 100 });

      expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(LedgerErrorKind.TIMEOUT);
      expect(signRequests(ledger.state.apdus)).toBe(0);
    });

    it.each([
      ['a 1.x', { version: [1, 5, 3] as [number, number, number] }, LedgerErrorKind.APP_OUTDATED],
      ['a test-mode', { testMode: true }, LedgerErrorKind.UNAVAILABLE],
    ])('refuses %s Cosmos app', async (_label, options, kind) => {
      const { service, request } = await setup(options);

      expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(kind);
    });

    it('asks to update a 1.x Cosmos app to 2.0.0 or later', async () => {
      const { service, ledger, request } = await setup({ version: [1, 5, 3] });
      const error = await service.sign(request, SIGN_BYTES).catch((caught: unknown) => caught);

      expect(error).toMatchObject({ kind: LedgerErrorKind.APP_OUTDATED, message: expect.stringContaining('Cosmos app 1.5.3; Adena needs 2.0.0 or later') });
      expect(signRequests(ledger.state.apdus)).toBe(0);
    });

    it('fails a signature whose link drops mid-request, then signs on retry over a new link', async () => {
      const { service, ledger, bluetooth, request } = await setup({ holdSign: true });
      const first = service.sign(request, SIGN_BYTES);

      await ledger.whenSignHeld();
      bluetooth.dropLink();
      expect(await kindOf(first)).toBe(LedgerErrorKind.DISCONNECTED);
      expect(ledger.state.signed).toHaveLength(0);

      await expect(service.sign(request, SIGN_BYTES)).resolves.toHaveLength(64);
      expect(bluetooth.control.connects).toBe(2);
    });

    it('cancels at once, closes the link and ignores the late device answer', async () => {
      const { service, ledger, bluetooth, request, activity } = await setup({ holdSign: true });
      const signing = service.sign(request, SIGN_BYTES);

      await ledger.whenSignHeld();
      service.cancel();
      expect(await kindOf(signing)).toBe(LedgerErrorKind.CANCELLED);
      expect(bluetooth.control.connections[0].closed()).toBe(true);
      expect(activity[activity.length - 1].phase).toBe(LedgerPhase.IDLE);
      ledger.releaseSign();
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(ledger.state.signed).toHaveLength(0);
    });

    describe('a request that settles while the link is still opening', () => {
      const OTHER_DEVICE = { id: 'nano-x-9f8e', name: 'Nano X 9F8E' };

      it('a lock stops the pending connect and leaves no link open', async () => {
        const { service, bluetooth, request } = await setup();

        bluetooth.control.holdNextConnect = true;
        const signing = service.sign(request, SIGN_BYTES);

        await bluetooth.whenConnectHeld();
        // What locking the wallet runs.
        await service.disconnect();
        expect(await kindOf(signing)).toBe(LedgerErrorKind.CANCELLED);
        expect(bluetooth.control.cancelledConnects).toEqual([FAKE_DEVICE.id]);
        await bluetooth.releaseConnect();
        expect(bluetooth.control.connections).toHaveLength(0);
        expect(service.connectedDevice).toBeNull();
      });

      it('a lock closes the link that opens anyway once the cancel came too late', async () => {
        const { service, bluetooth, request } = await setup();

        bluetooth.control.holdNextConnect = true;
        bluetooth.control.cancelStopsConnect = false;
        const signing = service.sign(request, SIGN_BYTES);

        await bluetooth.whenConnectHeld();
        await service.disconnect();
        expect(await kindOf(signing)).toBe(LedgerErrorKind.CANCELLED);
        await bluetooth.releaseConnect();
        expect(bluetooth.control.connections).toHaveLength(1);
        expect(bluetooth.control.connections[0].closed()).toBe(true);
        expect(service.connectedDevice).toBeNull();
      });

      it('a connect that times out and opens late does not replace the next request\'s link', async () => {
        const { service, bluetooth, request } = await setup({}, { ...TEST_LEDGER_TIMING, signMs: 100 });

        bluetooth.control.devices = [FAKE_DEVICE, OTHER_DEVICE];
        bluetooth.control.holdNextConnect = true;
        bluetooth.control.cancelStopsConnect = false;
        expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(LedgerErrorKind.TIMEOUT);

        await expect(service.sign({ ...request, deviceId: OTHER_DEVICE.id }, SIGN_BYTES)).resolves.toHaveLength(64);
        await bluetooth.releaseConnect();

        const [next, late] = bluetooth.control.connections;

        expect(late.device.id).toBe(FAKE_DEVICE.id);
        expect(late.closed()).toBe(true);
        expect(next.closed()).toBe(false);
        expect(service.connectedDevice?.id).toBe(OTHER_DEVICE.id);
        await expect(service.sign({ ...request, deviceId: OTHER_DEVICE.id }, SIGN_BYTES)).resolves.toHaveLength(64);
        expect(bluetooth.control.connects).toBe(2);
      });

      it('a late link to the same device is not adopted and does not close the next request\'s link', async () => {
        const { service, bluetooth, request } = await setup({}, { ...TEST_LEDGER_TIMING, signMs: 100 });

        bluetooth.control.holdNextConnect = true;
        bluetooth.control.cancelStopsConnect = false;
        expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(LedgerErrorKind.TIMEOUT);

        await expect(service.sign(request, SIGN_BYTES)).resolves.toHaveLength(64);
        await bluetooth.releaseConnect();

        const [next] = bluetooth.control.connections;

        expect(next.closed()).toBe(false);
        // Only the adopted link reports its drop to the service.
        next.drop();
        expect(service.connectedDevice).toBeNull();
      });
    });

    describe('with another Ledger linked', () => {
      const OTHER_DEVICE = { id: 'nano-x-9f8e', name: 'Nano X 9F8E' };

      it('signs with the account\'s own Ledger instead of the linked one', async () => {
        const { service, bluetooth, request } = await setup();
        const other = createFakeLedger({ mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
        const connect = bluetooth.factory.connect;

        bluetooth.control.devices = [FAKE_DEVICE, OTHER_DEVICE];
        // The other device holds another seed.
        bluetooth.factory.connect = async (deviceId, timeoutMs) => (deviceId === OTHER_DEVICE.id ? other.connect(OTHER_DEVICE) : connect(deviceId, timeoutMs));
        await service.connect(OTHER_DEVICE);

        await expect(service.sign(request, SIGN_BYTES)).resolves.toHaveLength(64);
        expect(service.connectedDevice?.id).toBe(FAKE_DEVICE.id);
      });

      it('falls back to the linked Ledger when the account\'s own is not around', async () => {
        const { service, bluetooth, request } = await setup();

        bluetooth.control.devices = [OTHER_DEVICE];
        await service.connect(OTHER_DEVICE);

        await expect(service.sign(request, SIGN_BYTES)).resolves.toHaveLength(64);
        expect(service.connectedDevice?.id).toBe(OTHER_DEVICE.id);
        expect(bluetooth.control.connects).toBe(3);
      });
    });

    it('a cancel stops the nearby search, so a Ledger found later is not connected', async () => {
      const { service, bluetooth, request } = await setup();

      bluetooth.control.devices = [];
      const signing = service.sign({ ...request, deviceId: undefined }, SIGN_BYTES);

      for (let attempt = 0; attempt < 200 && bluetooth.activeScans() === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      service.cancel();
      expect(await kindOf(signing)).toBe(LedgerErrorKind.CANCELLED);
      expect(bluetooth.activeScans()).toBe(0);
      bluetooth.announce(FAKE_DEVICE);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(bluetooth.control.connects).toBe(0);
    });

    it('a cancelled request whose answer fails late leaves the retry\'s link alone', async () => {
      const { service, ledger, bluetooth, request } = await setup();

      await service.connect(FAKE_DEVICE);
      const [stale] = bluetooth.control.connections;
      const send = stale.send.bind(stale);
      let failLate: (error: Error) => void = () => undefined;

      // The signing APDU on the first link only fails after the retry is underway.
      stale.send = async (cla, ins, p1, p2, data) => (cla === 0x55 && ins === SIGN_INS && p1 === 2
        ? new Promise<Buffer>((_resolve, reject) => {
            failLate = reject;
          })
        : send(cla, ins, p1, p2, data));

      const first = service.sign(request, SIGN_BYTES);

      for (let attempt = 0; attempt < 200 && signRequests(ledger.state.apdus) === 0; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }

      service.cancel();
      expect(await kindOf(first)).toBe(LedgerErrorKind.CANCELLED);

      ledger.state.holdSign = true;
      const retry = service.sign(request, SIGN_BYTES);

      await ledger.whenSignHeld();
      failLate(Object.assign(new Error('Ledger Device was disconnected'), { name: 'DisconnectedDevice' }));
      await new Promise(resolve => setTimeout(resolve, 10));
      ledger.releaseSign();

      await expect(retry).resolves.toHaveLength(64);
      expect(bluetooth.control.connections[1].closed()).toBe(false);
    });

    it('a retry waits for the cancelled request\'s link to finish closing before reopening the device', async () => {
      const { service, ledger, bluetooth, request } = await setup({ holdSign: true });
      const first = service.sign(request, SIGN_BYTES);

      await ledger.whenSignHeld();
      const [stale] = bluetooth.control.connections;
      const close = stale.close.bind(stale);
      let finishClose: () => void = () => undefined;

      // The native disconnect arrives only later.
      stale.close = () => new Promise<void>((resolve) => {
        finishClose = () => void close().then(resolve);
      });
      service.cancel();
      expect(await kindOf(first)).toBe(LedgerErrorKind.CANCELLED);

      ledger.state.holdSign = false;
      const retry = service.sign(request, SIGN_BYTES);

      await new Promise(resolve => setTimeout(resolve, 20));
      expect(bluetooth.control.connects).toBe(1);
      finishClose();

      await expect(retry).resolves.toHaveLength(64);
      expect(bluetooth.control.connects).toBe(2);
    });

    it('searches nearby when the account\'s device id is unknown', async () => {
      const { service, bluetooth, request } = await setup();

      await expect(service.sign({ ...request, deviceId: 'forgotten' }, SIGN_BYTES)).resolves.toHaveLength(64);
      expect(bluetooth.control.scans).toBe(1);
    });

    it('reports no device when none is found', async () => {
      const { service, bluetooth, request } = await setup();

      bluetooth.control.devices = [];
      expect(await kindOf(service.sign({ ...request, deviceId: undefined }, SIGN_BYTES))).toBe(LedgerErrorKind.NO_DEVICE);
    });

    it('reports a failed pairing instead of searching elsewhere', async () => {
      const { service, bluetooth, request } = await setup();

      bluetooth.control.connectError = Object.assign(new Error('pairing failed'), { name: 'PairingFailed' });
      expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(LedgerErrorKind.PAIRING_FAILED);
      expect(bluetooth.control.scans).toBe(0);
    });

    it('runs requests one at a time', async () => {
      const { service, ledger, request } = await setup({ holdSign: true });
      const first = service.sign(request, SIGN_BYTES);
      const second = service.sign(request, SIGN_BYTES);

      await ledger.whenSignHeld();
      expect(signRequests(ledger.state.apdus)).toBe(2);
      ledger.releaseSign();
      await expect(first).resolves.toHaveLength(64);
      await expect(second).resolves.toHaveLength(64);
    });
  });

  describe('Bluetooth state', () => {
    it.each<[string, Partial<{ state: BluetoothState; permission: BluetoothPermission }>, LedgerErrorKind]>([
      ['off', { state: BluetoothState.POWERED_OFF }, LedgerErrorKind.BLUETOOTH_OFF],
      ['unauthorized', { state: BluetoothState.UNAUTHORIZED }, LedgerErrorKind.PERMISSION_DENIED],
      ['unsupported', { state: BluetoothState.UNSUPPORTED }, LedgerErrorKind.BLUETOOTH_UNSUPPORTED],
      ['denied', { permission: BluetoothPermission.DENIED }, LedgerErrorKind.PERMISSION_DENIED],
      ['blocked', { permission: BluetoothPermission.BLOCKED }, LedgerErrorKind.PERMISSION_DENIED],
    ])('reports Bluetooth %s', async (_label, control, kind) => {
      const { service, bluetooth, request } = await setup();

      Object.assign(bluetooth.control, control);
      expect(await kindOf(service.assertBluetoothReady())).toBe(kind);
      expect(await kindOf(service.sign(request, SIGN_BYTES))).toBe(kind);
      expect(bluetooth.control.connects).toBe(0);
    });

    it('waits for an unknown state to settle', async () => {
      const { service, bluetooth } = await setup();

      bluetooth.control.state = BluetoothState.UNKNOWN;
      const ready = service.assertBluetoothReady();

      await new Promise(resolve => setTimeout(resolve, 10));
      bluetooth.setState(BluetoothState.POWERED_OFF);
      expect(await kindOf(ready)).toBe(LedgerErrorKind.BLUETOOTH_OFF);
    });

    it('is unavailable without a transport', async () => {
      const service = new LedgerService(null);

      expect(service.available).toBe(false);
      expect(await kindOf(service.sign({ hdIndex: 0, publicKey: 'x' }, SIGN_BYTES))).toBe(LedgerErrorKind.UNAVAILABLE);
    });
  });

  describe('account picker requests', () => {
    it('connects, waits for the app and reads five public keys at a time', async () => {
      const { service, ledger } = await setup();

      await expect(service.connect(FAKE_DEVICE)).resolves.toEqual(FAKE_DEVICE);
      await service.waitForCosmosApp();
      const accounts = await service.loadAccounts(5, 5);

      expect(accounts.map(account => account.hdIndex)).toEqual([5, 6, 7, 8, 9]);
      expect(accounts[0].publicKey).toBe(toBase64((await ledger.keyPairAt(5)).publicKey));
      expect(signRequests(ledger.state.apdus)).toBe(0);
    });

    it('reads a page from the picked Ledger after another request linked a different one', async () => {
      const { service, ledger, bluetooth } = await setup();
      const OTHER_DEVICE = { id: 'nano-x-9f8e', name: 'Nano X 9F8E' };
      const other = createFakeLedger({ mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
      const connect = bluetooth.factory.connect;

      bluetooth.control.devices = [FAKE_DEVICE, OTHER_DEVICE];
      bluetooth.factory.connect = async (deviceId, timeoutMs) => (deviceId === OTHER_DEVICE.id ? other.connect(OTHER_DEVICE) : connect(deviceId, timeoutMs));
      await service.connect(FAKE_DEVICE);
      // E.g. a dApp signature with an account from the other Ledger.
      await service.connect(OTHER_DEVICE);

      const [account] = await service.loadAccounts(0, 1, undefined, FAKE_DEVICE);

      expect(account.publicKey).toBe(toBase64((await ledger.keyPairAt(0)).publicKey));
      expect(service.connectedDevice?.id).toBe(FAKE_DEVICE.id);
    });

    describe('a request cancelled while Bluetooth is checked leaves the next request\'s link open', () => {
      const OTHER_DEVICE = { id: 'nano-x-9f8e', name: 'Nano X 9F8E' };

      it.each<[string, (service: LedgerService, token: LedgerCancelToken) => Promise<unknown>]>([
        ['a page read', (service, token) => service.loadAccounts(0, 1, token, FAKE_DEVICE)],
        ['a device pick', (service, token) => service.connect(FAKE_DEVICE, token)],
        ['a signature', (service, token) => {
          token.onCancel(() => service.cancel());
          return service.sign({ hdIndex: 0, publicKey: 'x', deviceId: FAKE_DEVICE.id }, SIGN_BYTES);
        }],
      ])('%s', async (_label, start) => {
        const { service, bluetooth } = await setup();
        const requestPermissions = bluetooth.factory.requestPermissions;
        let release: () => void = () => undefined;

        bluetooth.control.devices = [FAKE_DEVICE, OTHER_DEVICE];
        await service.connect(OTHER_DEVICE);
        // The stale request's Bluetooth check answers only after the next request linked its device.
        bluetooth.factory.requestPermissions = () => new Promise((resolve) => {
          bluetooth.factory.requestPermissions = requestPermissions;
          release = () => resolve(BluetoothPermission.GRANTED);
        });

        const token = new LedgerCancelToken();
        const stale = start(service, token);

        await new Promise(resolve => setTimeout(resolve, 10));
        token.cancel();
        expect(await kindOf(stale)).toBe(LedgerErrorKind.CANCELLED);
        await service.connect(OTHER_DEVICE);
        release();
        await new Promise(resolve => setTimeout(resolve, 10));

        expect(service.connectedDevice?.id).toBe(OTHER_DEVICE.id);
        expect(bluetooth.control.connections.filter(connection => !connection.closed()).map(connection => connection.device.id)).toEqual([OTHER_DEVICE.id]);
      });
    });

    it('needs a connection to read accounts', async () => {
      const { service } = await setup();

      expect(await kindOf(service.loadAccounts(0, 5))).toBe(LedgerErrorKind.DISCONNECTED);
    });

    it('a token cancels only the requests it was given', async () => {
      const { service, ledger, request } = await setup({ holdSign: true });
      const token = new LedgerCancelToken();

      await service.connect(FAKE_DEVICE);
      const signing = service.sign(request, SIGN_BYTES);
      const reading = service.loadAccounts(0, 5, token);

      await ledger.whenSignHeld();
      token.cancel();
      ledger.releaseSign();
      // The queued read settles as cancelled once it is its turn; the signature is not affected.
      await expect(signing).resolves.toHaveLength(64);
      expect(await kindOf(reading)).toBe(LedgerErrorKind.CANCELLED);
    });

    it('reports a locked device while waiting for the app', async () => {
      const { service, ledger } = await setup({ locked: true });
      const waiting: boolean[] = [];

      await service.connect(FAKE_DEVICE);
      const ready = service.waitForCosmosApp(({ locked }) => waiting.push(locked));

      await new Promise(resolve => setTimeout(resolve, 20));
      ledger.state.locked = false;
      await ready;
      expect(waiting[0]).toBe(true);
    });

    it('classifies an unexpected status from the device', async () => {
      const { service, bluetooth } = await setup();

      await service.connect(FAKE_DEVICE);
      bluetooth.control.connections[0].send = async () => {
        throw statusError(0x6e01);
      };

      expect(await kindOf(service.loadAccounts(0, 1))).toBe(LedgerErrorKind.APP_NOT_OPEN);
    });
  });
});
