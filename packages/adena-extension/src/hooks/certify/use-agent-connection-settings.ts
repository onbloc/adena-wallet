import {
  gnotToUgnot,
  hasNativeMessagingPermission,
  NATIVE_MESSAGING_PERMISSION,
  readAgentHostStatus,
  readAgentHostSwitch,
  ugnotToGnot,
} from '@common/utils/agent-connection';
import {
  AGENT_HOST_ENABLED_STORAGE_KEY,
  AGENT_HOST_STATUS_STORAGE_KEY,
  AgentHostStatus,
} from '@inject/agent-host/agent-host-protocol';
import {
  AgentPolicy,
  DEFAULT_AGENT_POLICY,
  dropConnectionGrants,
  readAgentPolicy,
  writeAgentPolicy,
} from '@inject/agent-host/agent-host-settings';
import { AgentPolicyKey, resolveAgentPolicyKey } from '@inject/agent-host/agent-policy-key';
import { useCallback, useEffect, useState } from 'react';

const LOCKED_POLICY_MESSAGE = 'Unlock Adena to change the agent settings.';
const PERMISSION_DENIED_MESSAGE = 'Permission to communicate with the agent host was not granted.';
const INVALID_MAX_SPEND_MESSAGE = 'Enter a positive GNOT amount with up to 6 decimal places.';

export interface UseAgentConnectionSettingsReturn {
  loaded: boolean;
  // The switch is on and the browser still grants the permission.
  enabled: boolean;
  switchOn: boolean;
  permitted: boolean;
  status: AgentHostStatus | null;
  // The policy is encrypted with the wallet password; false while locked.
  policyUnlocked: boolean;
  policy: AgentPolicy;
  maxSpendGnot: string;
  maxSpendChanged: boolean;
  maxSpendError: string | null;
  errorMessage: string | null;
  enable: () => Promise<boolean>;
  disable: () => Promise<void>;
  reloadPolicy: () => Promise<void>;
  setMasterRequestsAllowed: (allowed: boolean) => Promise<void>;
  setVmRunAllowed: (allowed: boolean) => Promise<void>;
  changeMaxSpendGnot: (value: string) => void;
  saveMaxSpend: () => Promise<void>;
}

export const useAgentConnectionSettings = (): UseAgentConnectionSettingsReturn => {
  const [loaded, setLoaded] = useState(false);
  const [switchOn, setSwitchOn] = useState(false);
  const [permitted, setPermitted] = useState(false);
  const [status, setStatus] = useState<AgentHostStatus | null>(null);
  const [policyKey, setPolicyKey] = useState<AgentPolicyKey | null>(null);
  const [policy, setPolicy] = useState<AgentPolicy>({ ...DEFAULT_AGENT_POLICY });
  const [savedMaxSpendGnot, setSavedMaxSpendGnot] = useState('');
  const [maxSpendGnot, setMaxSpendGnot] = useState('');
  const [maxSpendError, setMaxSpendError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const applyPolicy = useCallback((next: AgentPolicy) => {
    setPolicy(next);
    const gnot = ugnotToGnot(next.maxSpendLimitUgnot);
    setSavedMaxSpendGnot(gnot);
    setMaxSpendGnot(gnot);
    setMaxSpendError(null);
  }, []);

  const reloadPolicy = useCallback(async () => {
    const key = await resolveAgentPolicyKey();
    setPolicyKey(key);
    applyPolicy(await readAgentPolicy(key));
  }, [applyPolicy]);

  useEffect(() => {
    let active = true;
    const refreshPermission = (): void => {
      hasNativeMessagingPermission().then(value => active && setPermitted(value));
    };

    Promise.all([
      readAgentHostSwitch().catch(() => false),
      hasNativeMessagingPermission(),
      readAgentHostStatus().catch(() => null),
      reloadPolicy(),
    ]).then(([on, granted, current]) => {
      if (!active) {
        return;
      }
      setSwitchOn(on);
      setPermitted(granted);
      setStatus(current);
      setLoaded(true);
    });

    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (areaName === 'session' && AGENT_HOST_STATUS_STORAGE_KEY in changes) {
        setStatus((changes[AGENT_HOST_STATUS_STORAGE_KEY].newValue as AgentHostStatus) ?? null);
      }
      if (areaName === 'local' && AGENT_HOST_ENABLED_STORAGE_KEY in changes) {
        setSwitchOn(changes[AGENT_HOST_ENABLED_STORAGE_KEY].newValue === true);
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    chrome.permissions?.onAdded?.addListener(refreshPermission);
    chrome.permissions?.onRemoved?.addListener(refreshPermission);
    return (): void => {
      active = false;
      chrome.storage.onChanged.removeListener(onChanged);
      chrome.permissions?.onAdded?.removeListener(refreshPermission);
      chrome.permissions?.onRemoved?.removeListener(refreshPermission);
    };
  }, [reloadPolicy]);

  // Must run from a user gesture: it may show the browser's permission prompt.
  const enable = useCallback(async (): Promise<boolean> => {
    setErrorMessage(null);
    const granted = await chrome.permissions
      .request(NATIVE_MESSAGING_PERMISSION)
      .catch(() => false);
    setPermitted(granted);
    if (!granted) {
      setErrorMessage(PERMISSION_DENIED_MESSAGE);
      return false;
    }
    await chrome.storage.local.set({ [AGENT_HOST_ENABLED_STORAGE_KEY]: true });
    setSwitchOn(true);
    return true;
  }, []);

  // Turning the connection off revokes every agent process; each has to be
  // approved again after it is turned back on.
  const disable = useCallback(async (): Promise<void> => {
    setErrorMessage(null);
    await chrome.storage.local.set({ [AGENT_HOST_ENABLED_STORAGE_KEY]: false });
    await dropConnectionGrants();
    setSwitchOn(false);
  }, []);

  const updatePolicy = useCallback(
    async (update: Partial<AgentPolicy>): Promise<AgentPolicy | null> => {
      if (!policyKey) {
        setErrorMessage(LOCKED_POLICY_MESSAGE);
        return null;
      }
      const next = await writeAgentPolicy(policyKey, update);
      setPolicy(next);
      return next;
    },
    [policyKey],
  );

  const setMasterRequestsAllowed = useCallback(
    async (allowed: boolean) => {
      await updatePolicy({ masterRequestsAllowed: allowed });
    },
    [updatePolicy],
  );

  const setVmRunAllowed = useCallback(
    async (allowed: boolean) => {
      await updatePolicy({ vmRunAllowed: allowed });
    },
    [updatePolicy],
  );

  const changeMaxSpendGnot = useCallback((value: string) => {
    setMaxSpendGnot(value);
    setMaxSpendError(null);
  }, []);

  const saveMaxSpend = useCallback(async () => {
    const ugnot = gnotToUgnot(maxSpendGnot);
    if (!ugnot) {
      setMaxSpendError(INVALID_MAX_SPEND_MESSAGE);
      return;
    }
    const next = await updatePolicy({ maxSpendLimitUgnot: ugnot });
    if (next) {
      applyPolicy(next);
    }
  }, [maxSpendGnot, updatePolicy, applyPolicy]);

  return {
    loaded,
    enabled: switchOn && permitted,
    switchOn,
    permitted,
    status,
    policyUnlocked: policyKey !== null,
    policy,
    maxSpendGnot,
    maxSpendChanged: maxSpendGnot !== savedMaxSpendGnot,
    maxSpendError,
    errorMessage,
    enable,
    disable,
    reloadPolicy,
    setMasterRequestsAllowed,
    setVmRunAllowed,
    changeMaxSpendGnot,
    saveMaxSpend,
  };
};
