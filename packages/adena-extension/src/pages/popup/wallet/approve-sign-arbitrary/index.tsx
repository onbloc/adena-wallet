import {
  WalletResponseFailureType,
  WalletResponseRejectType,
  WalletResponseType,
} from '@adena-wallet/sdk';
import UnknownLogo from '@assets/common-unknown-logo.svg';
import {
  createFaviconByHostname,
  decodeParameter,
  formatAddress,
  getSiteName,
  parseParameters,
} from '@common/utils/client-utils';
import { closeApprovalSurface } from '@common/utils/side-panel-approval';
import { Text } from '@components/atoms';
import { BottomFixedLoadingButtonGroup } from '@components/molecules';
import { useChain } from '@hooks/use-chain';
import { useAdenaContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useNetwork } from '@hooks/use-network';
import { InjectionMessage, InjectionMessageInstance } from '@inject/message';
import { createSessionAccountUnsupportedResponse } from '@inject/message/session-account-response';
import {
  SIGN_ARBITRARY_MULTISIG_ERROR,
  SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR,
  SignArbitraryExecuteType,
  SignArbitraryPopupData,
} from '@inject/types';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import {
  isAirgapAccount,
  isLedgerAccount,
  isMultisigAccount,
  isSessionAccount,
  validateArbitraryMessageContent,
  validateLedgerArbitraryMessage,
} from 'adena-module';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import styled from 'styled-components';

// Only the success response needs this: the SDK's `WalletMessageInfo` has no
// SIGN_ARBITRARY row, so `InjectionMessageInstance.success` would throw on
// destructure. Failures use the SDK builder, because every failure type here
// does have a row, and answering the same condition with two different shapes
// depending on whether the wallet was locked would be worse than the
// duplication. Consolidate once the SDK catches up.
function createSignArbitraryResponse(
  status: 'success' | 'failure',
  key: string | undefined,
  data?: Record<string, unknown>,
  message = '',
): InjectionMessage {
  return {
    code: status === 'success' ? 0 : 1,
    key,
    type: (SignArbitraryExecuteType.SIGN_ARBITRARY as unknown) as WalletResponseType,
    status,
    message,
    data,
  };
}

const NOTICE_MESSAGE
  = 'This signature proves you own this address. \nIt isn’t a transaction and won’t move funds.';

// Bidirectional controls, shown as code points so they cannot reorder the text.
const BIDI_CONTROL = /([\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069])/;

function renderVisibleBidi(text: string): React.ReactNode[] {
  return text.split(BIDI_CONTROL).map((part, index) =>
    index % 2 === 1
      ? (
          <span key={index} className='bidi-control'>
            {`[U+${part.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}]`}
          </span>
        )
      : part,
  );
}

const ApproveSignArbitraryContainer: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { walletService, transactionService } = useAdenaContext();
  const { currentAccount } = useCurrentAccount();
  const { currentNetwork } = useNetwork();
  const chain = useChain();

  const [key, setKey] = useState<string>('');
  const [hostname, setHostname] = useState<string>('');
  const [protocol, setProtocol] = useState<string>('');
  const [favicon, setFavicon] = useState<string | null>(null);
  const [signer, setSigner] = useState<string>('');
  const [message, setMessage] = useState<string>('');
  const [origin, setOrigin] = useState<string>('');
  const [purpose, setPurpose] = useState<string>('');
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    walletService
      .isLocked()
      .then(locked => locked && navigate(RoutePath.ApproveLogin + location.search));
  }, [walletService]);

  // Refused for the same reason the Cosmos handlers refuse it: a SessionAccount
  // is a Gno-only sub-key, so signing with it would prove the session key while
  // the dApp believes the master address was proven. The background handler
  // rejects this too; the check is repeated here because the account is only
  // known for certain after unlock.
  useEffect(() => {
    if (!currentAccount || !key) return;
    if (isSessionAccount(currentAccount)) {
      chrome.runtime.sendMessage(createSessionAccountUnsupportedResponse(key));
      closeApprovalSurface(key);
    }
  }, [currentAccount, key]);

  // An airgap account holds no key here at all, which is what the shared
  // sign-failed screen explains. Matches approve-sign, approve-sign-transaction,
  // approve-transaction-main and sign-multisig-transaction.
  useEffect(() => {
    if (!currentAccount) return;
    if (isAirgapAccount(currentAccount)) {
      navigate(RoutePath.ApproveSignFailed);
    }
  }, [currentAccount, navigate]);

  // A multisig account is a set of signers rather than one key, so `signRaw`
  // throws by design. The sign-failed screen above speaks only about airgap
  // accounts, so answer the dApp instead of showing the user the wrong reason.
  useEffect(() => {
    if (!currentAccount || !key) return;
    if (isMultisigAccount(currentAccount)) {
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNSUPPORTED_TYPE,
          { error: SIGN_ARBITRARY_MULTISIG_ERROR },
          key,
        ),
      );
      closeApprovalSurface(key);
    }
  }, [currentAccount, key]);

  // The dApp names the address it expects to sign with. Refuse before the
  // window is shown rather than on approval: a prompt that says signing proves
  // you control this address, while displaying one you do not, is misleading,
  // and approving it could never have produced a signature anyway.
  useEffect(() => {
    if (!currentAccount || !key || !signer) return;
    let cancelled = false;

    currentAccount.getAddress(chain.bech32Prefix).then((address) => {
      if (cancelled || address === signer) return;
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.ACCOUNT_MISMATCH,
          { error: SIGN_ARBITRARY_SIGNER_MISMATCH_ERROR },
          key,
        ),
      );
      closeApprovalSurface(key);
    });

    return () => {
      cancelled = true;
    };
  }, [currentAccount, key, signer, chain]);

  useEffect(() => {
    try {
      const params = parseParameters(location.search);
      setKey(params.key);
      setHostname(params.hostname);
      setProtocol(params.protocol);
      if (params.data) {
        const requestData = decodeParameter(params.data) as InjectionMessage | null;
        if (!requestData) return;
        const data = (requestData.data ?? {}) as SignArbitraryPopupData;
        setSigner(data.signer);
        setMessage(data.data);
        setOrigin(data.origin);
        setPurpose(data.purpose);
      }
    }
    catch (error) {
      console.warn('[ApproveSignArbitrary] initRequest failed:', error);
    }
  }, [location]);

  useEffect(() => {
    if (!hostname) return;
    createFaviconByHostname(`${protocol}//${hostname}`)
      .then(setFavicon)
      .catch(() => setFavicon(null));
  }, [hostname, protocol]);

  const siteName = useMemo(() => getSiteName(protocol, hostname), [protocol, hostname]);

  const onClickCancel = useCallback(() => {
    chrome.runtime.sendMessage(
      InjectionMessageInstance.failure(WalletResponseRejectType.SIGN_REJECTED, {}, key),
    );
    closeApprovalSurface(key);
  }, [key]);

  const ledgerUnsupported = useMemo(() => {
    if (!currentAccount || !isLedgerAccount(currentAccount) || !currentNetwork || !signer) {
      return null;
    }
    if (!message || !origin || !purpose) {
      return null;
    }
    return validateLedgerArbitraryMessage({
      chainId: currentNetwork.networkId,
      signer,
      data: message,
      origin,
      purpose,
    });
  }, [currentAccount, currentNetwork, signer, message, origin, purpose]);

  const onClickApprove = useCallback(async () => {
    if (!currentAccount || !currentNetwork || !signer || !message || !origin || !purpose) {
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNEXPECTED_ERROR,
          { error: 'Sign state not ready' },
          key,
        ),
      );
      closeApprovalSurface(key);
      return;
    }

    // The network can change while the window is open, so check the chain id it
    // has now; a document verifiers refuse is not signed.
    const invalid = validateArbitraryMessageContent({
      chainId: currentNetwork.networkId,
      signer,
      data: message,
      origin,
      purpose,
    });
    if (invalid) {
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(WalletResponseFailureType.INVALID_FORMAT, { error: invalid }, key),
      );
      closeApprovalSurface(key);
      return;
    }

    if (isLedgerAccount(currentAccount)) {
      if (ledgerUnsupported) {
        chrome.runtime.sendMessage(
          InjectionMessageInstance.failure(
            WalletResponseFailureType.UNSUPPORTED_TYPE,
            { error: ledgerUnsupported },
            key,
          ),
        );
        closeApprovalSurface(key);
        return;
      }
      navigate(RoutePath.ApproveSignArbitraryLedgerLoading, {
        state: {
          chainId: currentNetwork.networkId,
          signer,
          data: message,
          origin,
          purpose,
          responseKey: key,
        },
      });
      return;
    }

    setProcessing(true);
    try {
      const response = await transactionService.signArbitraryDoc(currentAccount.id, {
        chainId: currentNetwork.networkId,
        signer,
        data: message,
        origin,
        purpose,
      });
      chrome.runtime.sendMessage(createSignArbitraryResponse('success', key, { ...response }));
      closeApprovalSurface(key);
    }
    catch (error) {
      const detail = (error as Error)?.message ?? String(error);
      setProcessing(false);
      chrome.runtime.sendMessage(
        InjectionMessageInstance.failure(
          WalletResponseFailureType.UNEXPECTED_ERROR,
          { error: detail },
          key,
        ),
      );
    }
  }, [
    currentAccount,
    currentNetwork,
    chain,
    signer,
    message,
    origin,
    purpose,
    transactionService,
    key,
    navigate,
    ledgerUnsupported,
  ]);

  const approveDisabled
    = processing || !currentAccount || !currentNetwork || !message || !origin || !purpose;

  return (
    <Wrapper>
      <Text className='main-title' type='header4'>
        Sign Message
      </Text>

      <div className='domain-wrapper'>
        <img className='logo' src={favicon || UnknownLogo} alt='logo img' />
        <span>{siteName || hostname}</span>
      </div>

      <div className='row'>
        <span className='key'>Origin</span>
        <span className='value full'>{origin || '—'}</span>
      </div>

      <div className='row'>
        <span className='key'>Purpose</span>
        <span className='value full'>{purpose || '—'}</span>
      </div>

      <div className='row'>
        <span className='key'>Network</span>
        <span className='value'>{currentNetwork?.networkId || '—'}</span>
      </div>

      <div className='row'>
        <span className='key'>Fee</span>
        <span className='value'>None</span>
      </div>

      <div className='row'>
        <span className='key'>Signing with</span>
        <span className='value'>{signer ? formatAddress(signer, 8) : '—'}</span>
      </div>

      <div className='message-wrapper'>
        <span className='message-title'>Message</span>
        <div className='message-box'>
          <pre className='message'>{renderVisibleBidi(message)}</pre>
        </div>
      </div>

      {ledgerUnsupported && <span className='notice warning'>{ledgerUnsupported}</span>}
      <span className='notice'>{NOTICE_MESSAGE}</span>

      <BottomFixedLoadingButtonGroup
        filled
        leftButton={{
          text: 'Cancel',
          onClick: onClickCancel,
        }}
        rightButton={{
          primary: true,
          text: 'Sign',
          loading: processing,
          disabled: approveDisabled,
          onClick: onClickApprove,
        }}
      />
    </Wrapper>
  );
};

export default ApproveSignArbitraryContainer;

const Wrapper = styled.div`
  ${mixins.flex({ justify: 'flex-start' })};
  width: 100%;
  padding: 0 20px 96px 20px;
  align-self: center;

  .main-title {
    text-overflow: ellipsis;
    margin-top: 24px;
    overflow: hidden;
    white-space: nowrap;
    width: 100%;
    text-align: center;
  }

  .domain-wrapper {
    ${mixins.flex({ direction: 'row', align: 'center', justify: 'center' })};
    width: 100%;
    min-height: 41px;
    border-radius: 24px;
    padding: 10px 18px;
    margin: 24px auto 12px auto;
    gap: 7px;
    background-color: ${getTheme('neutral', '_9')};
    ${fonts.body2Reg};

    .logo {
      width: 20px;
      height: 20px;
      border-radius: 50%;
    }
  }

  .row {
    ${mixins.flex({ direction: 'row', justify: 'space-between' })};
    width: 100%;
    min-height: 48px;
    padding: 10px 18px;
    margin-bottom: 8px;
    gap: 10px;
    border-radius: 30px;
    background-color: ${getTheme('neutral', '_9')};
    border: 1px solid ${getTheme('neutral', '_8')};
    ${fonts.body2Reg};

    .key {
      flex-shrink: 0;
      color: ${getTheme('neutral', 'a')};
    }

    .value {
      overflow: hidden;
      text-align: right;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Signed values: show them whole rather than cut a host suffix or port. */
    .value.full {
      overflow: visible;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }

  .message-wrapper {
    ${mixins.flex({ justify: 'flex-start' })};
    width: 100%;
    margin-bottom: 8px;

    .message-title {
      ${fonts.body2Reg};
      color: ${getTheme('neutral', 'a')};
      margin-bottom: 5px;
    }

    .message-box {
      width: 100%;
      max-height: 200px;
      overflow-y: auto;
      padding: 12px 16px;
      border-radius: 24px;
      background-color: ${getTheme('neutral', '_9')};
      border: 1px solid ${getTheme('neutral', '_7')};
    }

    .message {
      margin: 0;
      ${fonts.body2Reg};
      white-space: pre-wrap;
      word-break: break-word;
    }

    .bidi-control {
      color: ${getTheme('red', '_5')};
    }
  }

  .notice {
    width: 100%;
    padding: 0 4px;
    margin-bottom: 20px;
    ${fonts.body2Reg};
    color: ${getTheme('neutral', 'a')};
    white-space: pre-wrap;

    &.warning {
      color: ${getTheme('red', '_5')};
    }
  }
`;
