import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseSuccessType,
} from '@adena-wallet/sdk';
import { decodeParameter, parseParameters } from '@common/utils/client-utils';
import {
  beginAnsweringApproval,
  closeApprovalSurface,
  leaveIfApprovalEnded,
} from '@common/utils/side-panel-approval';
import { CommonFullContentLayout } from '@components/atoms';
import ApproveChangingNetwork from '@components/pages/approve-changing-network/approve-changing-network/approve-changing-network';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { createSessionAccountUnsupportedResponse } from '@inject/message/session-account-response';
import { RoutePath } from '@types';
import { isSessionAccount } from 'adena-module';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

const ApproveChangingNetworkContainer: React.FC = () => {
  const { search } = useLocation();
  const navigate = useNavigate();
  const { currentNetwork, networks, changeNetwork } = useNetwork();
  const { walletService } = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const [requestData, setRequestData] = useState<InjectionMessage>();
  const [chainId, setChainId] = useState('');
  const [processing, setProcessing] = useState(false);
  const [response, setResponse] = useState<InjectionMessage>();
  const [done, setDone] = useState(false);
  // Set before the first await so a repeated click cannot start a second attempt.
  const changingRef = useRef(false);

  const changeable = useMemo(() => chainId.length > 0, [chainId]);

  const toNetwork = useMemo(() => {
    return networks.find(network => network.networkId === chainId);
  }, [networks, chainId]);

  useEffect(() => {
    if (search) {
      initRequestData();
    }
  }, [search]);

  useEffect(() => {
    if (!currentAccount || !requestData) {
      return;
    }
    if (isSessionAccount(currentAccount)) {
      chrome.runtime.sendMessage(createSessionAccountUnsupportedResponse(requestData.key));
      closeApprovalSurface(requestData.key);
    }
  }, [currentAccount, requestData]);

  const initRequestData = (): void => {
    const data = parseParameters(search);
    const parsedData = decodeParameter(data['data']);
    setRequestData({ ...parsedData, hostname: data['hostname'] });
    setChainId(parsedData?.data?.chainId || '');
  };

  const checkLockWallet = (): void => {
    walletService.isLocked().then(locked => locked && navigate(RoutePath.ApproveLogin + search));
  };

  const onClickChangeNetwork = useCallback(async () => {
    if (changingRef.current || leaveIfApprovalEnded(requestData?.key)) {
      return;
    }
    changingRef.current = true;
    setProcessing(true);
    const network = networks.find(
      network => network.chainId === chainId && network.deleted !== true,
    );
    if (!network) {
      setResponse(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNADDED_NETWORK,
          requestData?.data,
          requestData?.key,
        ),
      );
      return;
    }
    // The background may already have replaced this request; it must agree first.
    if (!(await beginAnsweringApproval(requestData?.key))) {
      return;
    }
    const changed = await changeNetwork(network.id);
    if (!changed) {
      changingRef.current = false;
      setProcessing(false);
      return;
    }
    setResponse(
      InjectionMessageInstance.success(
        WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS,
        requestData?.data,
        requestData?.key,
      ),
    );
    setDone(true);
  }, [changeNetwork, requestData, chainId, networks]);

  const onResponse = useCallback(() => {
    if (done && response) {
      chrome.runtime.sendMessage(response);
    }
  }, [done, response]);

  const onTimeout = (): void => {
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(
        WalletResponseFailureType.NETWORK_TIMEOUT,
        {},
        requestData?.key,
      ),
    );
  };

  const onClickCancel = useCallback(() => {
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(
        WalletResponseRejectType.SWITCH_NETWORK_REJECTED,
        requestData?.data,
        requestData?.key,
      ),
    );
  }, [requestData]);

  useEffect(() => {
    checkLockWallet();
  }, [walletService]);

  return (
    <CommonFullContentLayout>
      <ApproveChangingNetwork
        fromChain={{
          name: currentNetwork.networkName,
        }}
        toChain={{
          name: toNetwork?.networkName || '',
        }}
        changeable={changeable}
        processing={processing}
        done={done}
        changeNetwork={onClickChangeNetwork}
        cancel={onClickCancel}
        onResponse={onResponse}
        onTimeout={onTimeout}
      />
    </CommonFullContentLayout>
  );
};

export default ApproveChangingNetworkContainer;
