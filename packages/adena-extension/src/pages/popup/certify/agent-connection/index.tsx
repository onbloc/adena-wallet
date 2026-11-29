import { isSessionMasterAccount } from '@common/utils/account-session';
import {
  agentSetupStepOf,
  hostBusyText,
  openAgentSetupPage,
  sessionNoticeText,
} from '@common/utils/agent-connection';
import { DefaultInput, Text } from '@components/atoms';
import Toggle from '@components/atoms/toggle';
import { BottomFixedButton } from '@components/molecules';
import { useAgentConnectionSettings } from '@hooks/certify/use-agent-connection-settings';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import { useMasterSessions } from '@hooks/wallet/use-master-sessions';
import mixins from '@styles/mixins';
import { fonts } from '@styles/theme';
import { RoutePath } from '@types';
import type { JSX } from 'react';
import React, { useCallback, useMemo } from 'react';
import styled, { useTheme } from 'styled-components';

export const AgentConnection = (): JSX.Element => {
  const theme = useTheme();
  const { goBack, navigate } = useAppNavigate();
  const { currentAccount, currentAddress } = useCurrentAccount();
  // Sessions are revoked on chain only; switching agents off just pauses them.
  const masterAddress
    = currentAccount && currentAddress && isSessionMasterAccount(currentAccount)
      ? currentAddress
      : undefined;
  const { entries: sessions } = useMasterSessions(masterAddress);
  const activeSessions = useMemo(
    () => sessions.filter(entry => entry.status === 'ACTIVE').length,
    [sessions],
  );
  const settings = useAgentConnectionSettings();
  const { enabled, permitted, status, policy, maxSpendGnot, maxSpendError, errorMessage } = settings;
  const { enable, disable } = settings;

  // Granting the permission can restart Adena, which closes this popup; the
  // setup page walks through it and reopens itself afterwards.
  const onToggle = useCallback(
    async (activated: boolean) => {
      if (!activated) {
        await disable();
        return;
      }
      if (!permitted) {
        await openAgentSetupPage();
        return;
      }
      await enable();
    },
    [permitted, enable, disable],
  );

  const setupStep = agentSetupStepOf({
    hasWallet: true,
    enabled,
    permitted,
    locked: false,
    status,
  });
  const setupPending = enabled && setupStep !== 'ready';

  const statusText = !enabled
    ? 'Disabled'
    : status?.connected
      ? 'Connected'
      : setupStep === 'host_busy' && status
        ? hostBusyText(status)
        : setupStep === 'restart'
          ? 'Restart Adena to finish turning on the agent connection.'
          : status?.error
            ? `Not connected: ${status.error}`
            : 'Not connected';

  return (
    <Wrapper>
      <Text type='header4'>AI Agent Connection</Text>
      <Description type='body2Reg' color={theme.neutral.a}>
        Allow AI agents on this computer to request session accounts through the Adena agent host.
        Every session request and revocation still needs your approval.
      </Description>
      <ToggleRow>
        <Text type='body2Bold'>Enable agent connection</Text>
        <Toggle activated={enabled} onToggle={onToggle} />
      </ToggleRow>
      <Text type='body3Reg' color={status?.connected ? theme.green._5 : theme.neutral.a}>
        {statusText}
      </Text>
      {setupPending && (
        <ActionButton type='button' onClick={openAgentSetupPage}>
          Continue setup in a new tab
        </ActionButton>
      )}
      <Text type='body3Reg' color={!enabled && activeSessions > 0 ? theme.red._5 : theme.neutral.a}>
        {sessionNoticeText(enabled, activeSessions)}
      </Text>
      {masterAddress && (
        <ActionButton
          type='button'
          onClick={(): void => navigate(RoutePath.ManageSessions, { state: { masterAddress } })}
        >
          {activeSessions > 0
            ? `Review and revoke sessions (${activeSessions} active)`
            : 'Review and revoke sessions'}
        </ActionButton>
      )}
      {enabled && (
        <>
          <ToggleRow>
            <Text type='body2Bold'>Allow master account requests</Text>
            <Toggle
              activated={policy.masterRequestsAllowed}
              onToggle={settings.setMasterRequestsAllowed}
            />
          </ToggleRow>
          <Text type='body3Reg' color={theme.neutral.a}>
            When on, agents may ask you to approve and sign transactions with your account directly,
            including package deployments. When off, agents can only act through session accounts
            you approve.
          </Text>
          <ToggleRow>
            <Text type='body2Bold'>Allow script (vm/run) sessions</Text>
            <Toggle activated={policy.vmRunAllowed} onToggle={settings.setVmRunAllowed} />
          </ToggleRow>
          <Text type='body3Reg' color={theme.neutral.a}>
            When on, agents may ask for sessions that run their own code (vm/run). That code acts as
            you and can call any realm, including moving tokens and NFTs the spend limit does not
            cover. When off, sessions can only call the realms you approve one by one.
          </Text>
          <SettingTitle type='body2Bold'>Maximum session spend limit (GNOT)</SettingTitle>
          <InputRow>
            <DefaultInput
              value={maxSpendGnot}
              inputMode='decimal'
              error={maxSpendError !== null}
              onChange={(event): void => settings.changeMaxSpendGnot(event.target.value)}
            />
            <ActionButton
              type='button'
              disabled={!settings.maxSpendChanged}
              onClick={settings.saveMaxSpend}
            >
              Save
            </ActionButton>
          </InputRow>
          {maxSpendError && (
            <Text type='body3Reg' color={theme.red._5}>
              {maxSpendError}
            </Text>
          )}
          <Text type='body3Reg' color={theme.neutral.a}>
            The most GNOT one agent session can spend over its whole lifetime, gas fees included,
            even if its spend limit resets periodically. It does not limit tokens or NFTs held by
            realms: a session allowed to call a realm can move them, so approve realm paths with care.
          </Text>
        </>
      )}
      {errorMessage && (
        <Text type='body3Reg' color={theme.red._5} margin='8px 0px 0px 0px'>
          {errorMessage}
        </Text>
      )}
      <BottomFixedButton onClick={goBack} />
    </Wrapper>
  );
};

const Wrapper = styled.main`
  ${mixins.flex({ align: 'flex-start', justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  padding-top: 24px;
  padding-bottom: 103px;
  overflow-y: auto;
`;

const Description = styled(Text)`
  margin-top: 12px;
`;

const ToggleRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'center', justify: 'space-between' })};
  width: 100%;
  margin: 24px 0px 8px 0px;
`;

const SettingTitle = styled(Text)`
  margin: 24px 0px 8px 0px;
`;

const InputRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'center', justify: 'space-between' })};
  width: 100%;
  gap: 8px;
  margin-bottom: 8px;
`;

const ActionButton = styled.button`
  flex-shrink: 0;
  margin-top: 12px;
  padding: 8px 12px;
  border-radius: 18px;
  background-color: ${({ theme }): string => theme.primary._6};
  color: ${({ theme }): string => theme.neutral._1};
  ${fonts.body2Bold};
  cursor: pointer;
  ${InputRow} & {
    margin-top: 0px;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
`;
