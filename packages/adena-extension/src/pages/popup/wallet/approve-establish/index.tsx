import { WalletResponseFailureType, WalletResponseSuccessType } from '@adena-wallet/sdk';
import DefaultFavicon from '@assets/favicon-default.svg';
import {
  createFaviconByHostname,
  decodeParameter,
  getSiteName,
  parseParameters,
} from '@common/utils/client-utils';
import { fetchHealth } from '@common/utils/fetch-utils';
import { closeApprovalSurface, leaveIfApprovalEnded } from '@common/utils/side-panel-approval';
import WalletConnect, {
  WalletConnectRequester,
} from '@components/pages/approve-establish/wallet-connect/wallet-connect';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { useNetworkProfile } from '@hooks/use-network-profile';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { EstablishRevert } from '@services/wallet/establish-revert';
import { RoutePath } from '@types';
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

function normalizeChainIds(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.length > 0 ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === 'string' && v.length > 0);
  }
  return [];
}

const requesterFrom = (value: unknown): WalletConnectRequester => {
  const raw = (value ?? {}) as Record<string, unknown>;
  const text = (field: unknown): string | undefined =>
    typeof field === 'string' && field.length > 0 ? field : undefined;
  return { client: text(raw.client), program: text(raw.program) };
};

const ApproveEstablishContainer: React.FC = () => {
  const normalNavigate = useNavigate();
  const location = useLocation();
  const { walletService, establishService, establishAtomOneService, chainRegistry }
    = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const { currentNetwork } = useNetwork();
  const profile = useNetworkProfile();
  const [key, setKey] = useState<string>('');
  const [appName, setAppName] = useState<string>('');
  const [hostname, setHostname] = useState<string>('');
  const [protocol, setProtocol] = useState<string>('');
  const [favicon, setFavicon] = useState<string | null>(null);
  const [chainIds, setChainIds] = useState<string[]>([]);
  // Agent processes ask again under a connected name; each needs its own approval.
  const [reapprove, setReapprove] = useState(false);
  const [requester, setRequester] = useState<WalletConnectRequester>();
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [response, setResponse] = useState<InjectionMessage>();
  const [processing, setProcessing] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    checkLockWallet();
  }, [walletService]);

  useEffect(() => {
    initRequestSite();
  }, [location]);

  useEffect(() => {
    checkEstablished();
  }, [key, hostname, currentAccount, currentNetwork, chainIds, reapprove]);

  const checkLockWallet = (): void => {
    walletService
      .isLocked()
      .then(locked => locked && normalNavigate(RoutePath.ApproveLogin + location.search));
  };

  const initRequestSite = async (): Promise<void> => {
    try {
      const { key, hostname, protocol, data } = parseParameters(location.search);
      setKey(key);
      setProtocol(protocol);
      setHostname(hostname);
      updateFavicon(`${protocol}//${hostname}`);
      if (data) {
        const message = decodeParameter(data);
        setAppName(message?.data?.name ?? 'Unknown');
        setChainIds(normalizeChainIds(message?.data?.chainIds));
        setReapprove(protocol === 'agent:' && message?.data?.reapprove === true);
        setRequester(protocol === 'agent:' ? requesterFrom(message?.data?.requester) : undefined);
      }
    }
    catch (e) {
      console.log(e);
    }
  };

  const serviceForChainGroup = useCallback(
    (chainGroup: string | undefined) => {
      // AtomOne is the only Cosmos chainGroup wired up today; everything else
      // (including future Gno-side chainGroups) writes to the Gno service.
      return chainGroup === 'atomone' ? establishAtomOneService : establishService;
    },
    [establishService, establishAtomOneService],
  );

  const checkEstablished = async (): Promise<void> => {
    if (!currentAccount || !key || !hostname) {
      setLoading(true);
      return;
    }
    const siteName = getSiteName(protocol, hostname);
    const accountId = currentAccount.id ?? '';
    // Multi-chain requests: short-circuit only when every requested chainId is
    // already established (per the chainId's chainGroup). Legacy single-chain
    // path keeps the pre-Stage-8 hostname-only check.
    const isEstablished
      = chainIds.length > 0
        ? (
            await Promise.all(
              chainIds.map((chainId) => {
                const chain = chainRegistry.getChainByChainId(chainId);
                return serviceForChainGroup(chain?.chainGroup).isEstablishedBy(
                  accountId,
                  siteName,
                  chainId,
                );
              }),
            )
          ).every(Boolean)
        : await establishService.isEstablishedBy(accountId, siteName);
    setLoading(false);
    if (isEstablished && !reapprove) {
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(WalletResponseFailureType.ALREADY_CONNECTED, {}, key),
      );
      return;
    }
  };

  const updateFavicon = async (hostname: string): Promise<void> => {
    const faviconData = await createFaviconByHostname(hostname);
    setFavicon(faviconData);
  };

  const establish = async (): Promise<void> => {
    setProcessing(true);
    const siteName = getSiteName(protocol, hostname);
    const accountId = currentAccount?.id ?? '';

    if (chainIds.length === 0) {
      const rpcUrl = profile?.chainType === 'gno' ? profile.rpcEndpoints[0] : '';
      const { url, healthy } = await checkHealth(rpcUrl);
      if (!healthy || url !== rpcUrl) {
        setResponse(
          InjectionMessageInstance.failure(WalletResponseFailureType.NETWORK_TIMEOUT, {}, key),
        );
        setDone(true);
        return;
      }
      // The request may have ended during the health check.
      if (leaveIfApprovalEnded(key)) {
        return;
      }

      try {
        const chainId = currentNetwork.chainId ?? '';
        const revert = await establishService.establishBy(accountId, chainId, {
          hostname: siteName,
          accountId,
          appName,
          favicon,
        });
        // The request may have ended while the connection was stored; its caller
        // was told it failed, so put back what was there before.
        if (leaveIfApprovalEnded(key)) {
          await establishService.revertEstablish(revert).catch(() => undefined);
          return;
        }
        // Agents bind their connection to the account approved here.
        setResponse(
          InjectionMessageInstance.success(
            WalletResponseSuccessType.CONNECTION_SUCCESS,
            reapprove ? { accountId } : {},
            key,
          ),
        );
      }
      catch (error) {
        setResponse(
          InjectionMessageInstance.failure(
            WalletResponseFailureType.UNEXPECTED_ERROR,
            { error: (error as Error)?.message ?? String(error) },
            key,
          ),
        );
      }
      setDone(true);
      return;
    }

    // Multi-chain: route each chainId to the matching service. On partial
    // failure, or when the request ends while writing, undo this request's
    // writes so the popup keeps its all-or-nothing UX contract. Undoing puts
    // back connections made before it and keeps ones a later approval made.
    const applied: Array<{
      service: ReturnType<typeof serviceForChainGroup>;
      revert: EstablishRevert;
    }> = [];
    const rollback = (): Promise<unknown> =>
      // Unwind in reverse order so rollback mirrors the persist sequence.
      Promise.allSettled(
        [...applied].reverse().map(({ service, revert }) => service.revertEstablish(revert)),
      );
    try {
      for (const chainId of chainIds) {
        const chain = chainRegistry.getChainByChainId(chainId);
        const service = serviceForChainGroup(chain?.chainGroup);
        const revert = await service.establishBy(accountId, chainId, {
          hostname: siteName,
          accountId,
          appName,
          favicon,
        });
        applied.push({ service, revert });
        // The request may have ended during this write; its caller was told it failed.
        if (leaveIfApprovalEnded(key)) {
          await rollback();
          return;
        }
      }
      setResponse(
        InjectionMessageInstance.success(WalletResponseSuccessType.CONNECTION_SUCCESS, {}, key),
      );
      setDone(true);
    }
    catch (error) {
      await rollback();
      setResponse(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNEXPECTED_ERROR,
          { error: (error as Error)?.message ?? String(error) },
          key,
        ),
      );
      setDone(true);
    }
  };

  const onResponse = useCallback(() => {
    if (done && response) {
      chrome.runtime.sendMessage(response);
    }
  }, [done, response]);

  const onTimeout = (): void => {
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(WalletResponseFailureType.NETWORK_TIMEOUT, {}, key),
    );
  };

  const checkHealth = async (rpcUrl: string): Promise<{ url: string; healthy: boolean }> => {
    const healthy = await fetchHealth(rpcUrl);
    return healthy;
  };

  const onClickCancel = (): void => {
    closeApprovalSurface(key);
  };

  const onClickConnect = (): void => {
    if (connected === false) {
      if (leaveIfApprovalEnded(key)) {
        return;
      }
      setConnected(true);
      establish().then(() => setConnected(true));
    }
  };

  return (
    <WalletConnect
      domain={getSiteName(protocol, hostname)}
      loading={loading}
      logo={favicon || DefaultFavicon}
      app={appName}
      requester={requester}
      processing={processing}
      done={done}
      onClickCancel={onClickCancel}
      onClickConnect={onClickConnect}
      onResponse={onResponse}
      onTimeout={onTimeout}
    />
  );
};

export default ApproveEstablishContainer;
