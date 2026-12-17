import { fromBase64 } from '@cosmjs/encoding';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { SelectAccountOption, SelectAccountsPage } from '../../components/pages';
import { ConnectLedgerPage, ConnectLedgerStep, LedgerDeviceView, LedgerProblemView } from '../../components/pages/ledger';
import { toErrorMessage } from '../../core/error-message';
import { classifyLedgerError, LedgerErrorKind } from '../../crypto/ledger/ledger-errors';
import { useContainer } from '../../di/container-provider';
import { BluetoothState } from '../../infrastructure/ledger/ledger-transport';
import { LedgerCancelToken } from '../../services/ledger.service';
import { loadLedgerAccountPage } from '../../services/ledger-account-preview';
import { ledgerAccountName, LedgerAccountsInput } from '../../services/wallet.service';
import { useToastStore } from '../../stores/toast.store';
import { compareAmount, formatTokenAmount } from '../../utils/amount';

// How long one search runs before "No Ledger found" is offered.
const SCAN_WINDOW_MS = 20_000;

type Stage = ConnectLedgerStep | { kind: 'accounts' };

interface Candidate {
  hdIndex: number;
  publicKey: string;
  address: string;
  // Formatted native balance; undefined while loading, null when it could not be read.
  balance?: string | null;
}

export interface LedgerConnectFlowProps {
  // Keys already in the wallet are left off the list.
  isExisting: (publicKey: string) => boolean;
  // Saves or stashes the picked accounts; a rejection keeps the list for another try.
  onSubmit: (input: LedgerAccountsInput) => Promise<void> | void;
  onBack: () => void;
}

const PROBLEM_TITLES: Partial<Record<LedgerErrorKind, string>> = {
  [LedgerErrorKind.BLUETOOTH_OFF]: 'Turn on Bluetooth',
  [LedgerErrorKind.BLUETOOTH_UNSUPPORTED]: 'Bluetooth is not available',
  [LedgerErrorKind.PERMISSION_DENIED]: 'Allow Bluetooth access',
  [LedgerErrorKind.PAIRING_FAILED]: 'Pairing failed',
  [LedgerErrorKind.PAIRING_REMOVED]: 'Pair your Ledger again',
  [LedgerErrorKind.DEVICE_LOCKED]: 'Unlock your Ledger',
  [LedgerErrorKind.APP_NOT_OPEN]: 'Open the Cosmos app',
  [LedgerErrorKind.APP_OUTDATED]: 'Update the Cosmos app',
  [LedgerErrorKind.NO_DEVICE]: 'No Ledger found',
};

// Bluetooth check > device search > pairing > Cosmos app > account picker. Every async step checks it is still the
// latest one, so a late answer from the device never changes a step the user already left.
export const LedgerConnectFlow = ({ isExisting, onSubmit, onBack }: LedgerConnectFlowProps): ReactElement => {
  const { ledgerService, chainRegistry, networkService } = useContainer();
  const showToast = useToastStore(state => state.show);
  const [stage, setStage] = useState<Stage>({ kind: 'checking' });
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState<Set<number>>(() => new Set());
  const [loadingMore, setLoadingMore] = useState(false);
  const [listed, setListed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const generationRef = useRef(0);
  // Cancels only this screen's device requests, never a signature another screen is waiting for.
  const tokenRef = useRef(new LedgerCancelToken());
  const stopScanRef = useRef<(() => void) | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const deviceRef = useRef<LedgerDeviceView | null>(null);
  const nextIndexRef = useRef(0);
  const loadingRef = useRef(false);
  const touchedRef = useRef(new Set<number>());
  const stageRef = useRef(stage);

  useEffect(() => {
    stageRef.current = stage;
  });

  const isCurrent = (generation: number): boolean => generationRef.current === generation;

  const cancelRequests = (): void => {
    tokenRef.current.cancel();
    tokenRef.current = new LedgerCancelToken();
  };

  const stopScan = (): void => {
    clearTimeout(scanTimerRef.current);
    stopScanRef.current?.();
    stopScanRef.current = null;
  };

  const problemOf = (error: unknown): LedgerProblemView => {
    const ledgerError = classifyLedgerError(error);
    const title = PROBLEM_TITLES[ledgerError.kind] ?? 'Could not connect your Ledger';

    if (ledgerError.kind === LedgerErrorKind.PERMISSION_DENIED) {
      return { title, description: ledgerError.message, actionLabel: 'Open Settings', onAction: () => void Linking.openSettings().catch(() => undefined) };
    }

    if (ledgerError.kind === LedgerErrorKind.BLUETOOTH_UNSUPPORTED) {
      return { title, description: ledgerError.message, actionLabel: 'Go back', onAction: onBack };
    }

    // Retrying starts over from the Bluetooth check.
    return { title, description: ledgerError.message, actionLabel: 'Try again', onAction: () => void start() };
  };

  const fail = (generation: number, error: unknown): void => {
    if (isCurrent(generation)) {
      stopScan();
      setStage({ kind: 'problem', problem: problemOf(error) });
    }
  };

  const scan = (generation: number): void => {
    const devices: LedgerDeviceView[] = [];

    stopScan();
    setStage({ kind: 'scanning', devices: [], searching: true });

    try {
      stopScanRef.current = ledgerService.scan((device) => {
        if (isCurrent(generation)) {
          devices.push(device);
          setStage({ kind: 'scanning', devices: [...devices], searching: true });
        }
      }, error => fail(generation, error));
    }
    catch (error) {
      fail(generation, error);
      return;
    }

    scanTimerRef.current = setTimeout(() => {
      if (isCurrent(generation)) {
        stopScan();
        setStage({ kind: 'scanning', devices: [...devices], searching: false });
      }
    }, SCAN_WINDOW_MS);
  };

  const start = async (): Promise<void> => {
    const generation = ++generationRef.current;

    stopScan();
    setStage({ kind: 'checking' });

    try {
      await ledgerService.assertBluetoothReady();
    }
    catch (error) {
      fail(generation, error);
      return;
    }

    if (isCurrent(generation)) {
      scan(generation);
    }
  };

  const toCandidate = (hdIndex: number, publicKey: string): Candidate => {
    const network = networkService.getCurrentNetwork();

    return { hdIndex, publicKey, address: chainRegistry.forNetwork(network).deriveAddress(fromBase64(publicKey), network) };
  };

  // Funded accounts start selected, unless the user already toggled them.
  const loadBalances = (generation: number, page: Candidate[]): void => {
    const network = networkService.getCurrentNetwork();
    const chain = chainRegistry.forNetwork(network);

    page.forEach(async ({ hdIndex, address }) => {
      const balance = await chain.getNativeBalance(address, network).catch(() => null);

      if (!isCurrent(generation)) {
        return;
      }

      const text = balance === null ? null : `${formatTokenAmount(balance.amount, balance.decimals, 6)} ${balance.symbol || network.nativeToken.symbol}`;

      setCandidates(current => current.map(item => (item.hdIndex === hdIndex ? { ...item, balance: text } : item)));

      if (balance !== null && compareAmount(balance.amount, '0') > 0 && !touchedRef.current.has(hdIndex)) {
        setSelected(current => new Set(current).add(hdIndex));
      }
    });
  };

  // `first`: the list is still empty, so a failure falls back to the problem view.
  const loadPage = async (generation: number, first = false): Promise<void> => {
    if (loadingRef.current) {
      return;
    }

    loadingRef.current = true;
    setLoadingMore(nextIndexRef.current > 0);

    try {
      const device = deviceRef.current;

      // The link may have dropped while picking: reconnect to the same device, keeping the list and selection.
      if (!first && device && ledgerService.connectedDevice?.id !== device.id) {
        await ledgerService.connect(device, tokenRef.current);
      }

      const page = await loadLedgerAccountPage((from, count) => ledgerService.loadAccounts(from, count, tokenRef.current), nextIndexRef.current, isExisting);

      if (!isCurrent(generation)) {
        return;
      }

      nextIndexRef.current = page.next;
      const fresh = page.accounts.map(({ hdIndex, publicKey }) => toCandidate(hdIndex, publicKey));

      setCandidates(current => [...current, ...fresh]);
      setListed(true);
      // The first new account starts selected, as on the phrase import list.
      setSelected(current => (current.size === 0 && fresh[0] ? new Set([fresh[0].hdIndex]) : current));
      loadBalances(generation, fresh);

      if (fresh.length === 0) {
        showToast('Every account on this page is already in your wallet.', 'info');
      }
    }
    catch (error) {
      if (!isCurrent(generation)) {
        return;
      }

      if (first) {
        fail(generation, error);
      }
      else {
        showToast(toErrorMessage(error), 'error');
      }
    }
    finally {
      loadingRef.current = false;

      if (isCurrent(generation)) {
        setLoadingMore(false);
      }
    }
  };

  const handleSelectDevice = async (device: LedgerDeviceView): Promise<void> => {
    const generation = ++generationRef.current;

    stopScan();
    setStage({ kind: 'connecting', deviceName: device.name });

    try {
      const connected = await ledgerService.connect(device, tokenRef.current);

      if (!isCurrent(generation)) {
        return;
      }

      setStage({ kind: 'openApp', deviceName: connected.name, locked: false });
      await ledgerService.waitForCosmosApp(({ locked }) => {
        if (isCurrent(generation)) {
          setStage({ kind: 'openApp', deviceName: connected.name, locked });
        }
      }, tokenRef.current);

      if (!isCurrent(generation)) {
        return;
      }

      deviceRef.current = connected;
      nextIndexRef.current = 0;
      touchedRef.current = new Set();
      setCandidates([]);
      setSelected(new Set());
      setListed(false);
      setStage({ kind: 'accounts' });
      await loadPage(generation, true);
    }
    catch (error) {
      fail(generation, error);
    }
  };

  // Stops the device request and goes back to the search.
  const handleCancel = (): void => {
    cancelRequests();
    void start();
  };

  const handleToggle = (hdIndex: number): void => {
    touchedRef.current.add(hdIndex);
    setSelected((current) => {
      const next = new Set(current);

      if (!next.delete(hdIndex)) {
        next.add(hdIndex);
      }

      return next;
    });
  };

  const balancesPending = candidates.some(candidate => candidate.balance === undefined);

  const handleSubmit = async (): Promise<void> => {
    const picked = candidates.filter(candidate => selected.has(candidate.hdIndex));
    const device = deviceRef.current;

    if (picked.length === 0 || balancesPending || submitting) {
      return;
    }

    setSubmitting(true);

    try {
      await onSubmit({
        accounts: picked.map(({ hdIndex, publicKey }) => ({ hdIndex, publicKey })),
        ...(device && { deviceName: device.name, deviceId: device.id }),
      });
    }
    catch (error) {
      showToast(toErrorMessage(error), 'error');
    }
    finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    void start();

    // Leaving stops the search and any device request; the link itself stays for signing.
    return (): void => {
      generationRef.current += 1;
      stopScan();
      tokenRef.current.cancel();
    };
    // Runs once per mount.
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, []);

  // Bluetooth switched off mid-flow, or back on while that was the problem shown.
  useEffect(() => ledgerService.onBluetoothStateChange((state) => {
    const current = stageRef.current;

    if (state === BluetoothState.POWERED_OFF && current.kind !== 'problem' && current.kind !== 'accounts' && current.kind !== 'checking') {
      generationRef.current += 1;
      stopScan();
      cancelRequests();
      setStage({ kind: 'problem', problem: problemOf({ name: 'BluetoothRequired' }) });
    }
    else if (state === BluetoothState.POWERED_ON && current.kind === 'problem' && current.problem.title === PROBLEM_TITLES[LedgerErrorKind.BLUETOOTH_OFF]) {
      void start();
    }
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }), [ledgerService]);

  // Back from the system settings with the permission granted.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const current = stageRef.current;

      if (state === 'active' && current.kind === 'problem' && current.problem.title === PROBLEM_TITLES[LedgerErrorKind.PERMISSION_DENIED]) {
        void start();
      }
    });

    return (): void => subscription.remove();
    // eslint-disable-next-line @eslint-react/exhaustive-deps
  }, []);

  if (stage.kind === 'accounts') {
    const accounts: SelectAccountOption[] = candidates.map(candidate => ({
      hdIndex: candidate.hdIndex,
      name: ledgerAccountName(candidate.hdIndex),
      address: candidate.address,
      balance: candidate.balance,
      selected: selected.has(candidate.hdIndex),
    }));

    return (
      <SelectAccountsPage
        accounts={accounts}
        loading={!listed}
        loadingMore={loadingMore}
        checkingBalances={balancesPending || submitting}
        onToggle={handleToggle}
        onLoadMore={() => void loadPage(generationRef.current)}
        onSubmit={() => void handleSubmit()}
        onBack={onBack}
      />
    );
  }

  return (
    <ConnectLedgerPage
      step={stage}
      onSelectDevice={device => void handleSelectDevice(device)}
      onSearchAgain={() => void start()}
      onCancel={handleCancel}
      onBack={onBack}
    />
  );
};
