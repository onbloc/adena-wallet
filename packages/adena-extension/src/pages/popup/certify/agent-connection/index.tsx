import { ADENA_AI_AGENTS_DOCS_PAGE } from '@common/constants/resource.constant';
import { isSessionMasterAccount } from '@common/utils/account-session';
import {
  AgentConnectionStatusView,
  agentSetupStepOf,
  connectionStatusViewOf,
  openAgentSetupPage,
  sessionNoticeText,
} from '@common/utils/agent-connection';
import { DefaultInput, Text } from '@components/atoms';
import Toggle from '@components/atoms/toggle';
import { BottomFixedButton } from '@components/molecules';
import { useAgentConnectionSettings } from '@hooks/certify/use-agent-connection-settings';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import useLink from '@hooks/use-link';
import { useMasterSessions } from '@hooks/wallet/use-master-sessions';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import type { JSX, ReactNode } from 'react';
import React, { useCallback, useMemo } from 'react';
import styled, { DefaultTheme, useTheme } from 'styled-components';

const toneColorOf = (tone: AgentConnectionStatusView['tone'], theme: DefaultTheme): string =>
  tone === 'success' ? theme.green._5 : tone === 'warning' ? theme.red._8 : theme.neutral._4;

export const AgentConnection = (): JSX.Element => {
  const theme = useTheme();
  const { goBack, navigate } = useAppNavigate();
  const { openLink } = useLink();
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
  const { enabled, permitted, status, checking, policy, maxSpendGnot, maxSpendError, errorMessage }
    = settings;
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

  const setupStep = agentSetupStepOf({ hasWallet: true, enabled, permitted, status });
  const statusView = connectionStatusViewOf(enabled, setupStep, status, checking);
  const statusColor = toneColorOf(statusView.tone, theme);

  return (
    <Wrapper>
      <Text type='header4'>AI Agent Connection</Text>
      <Text type='body2Reg' color={theme.neutral._3} margin='8px 0px 0px 0px'>
        Agents act through Gno session accounts, within limits you set — never with your keys.
        {' '}
        <DocsLink type='button' onClick={(): void => openLink(ADENA_AI_AGENTS_DOCS_PAGE)}>
          Learn more in the Adena Docs
        </DocsLink>
      </Text>

      <Card>
        <SettingHeader>
          <Text type='body1Bold'>Agent connection</Text>
          <Toggle activated={enabled} onToggle={onToggle} />
        </SettingHeader>
        <StatusRow>
          <StatusDot style={{ backgroundColor: statusColor }} />
          <Text type='body3Bold' color={statusColor}>
            {statusView.label}
          </Text>
        </StatusRow>
        {statusView.detail && <Hint>{statusView.detail}</Hint>}
        {enabled && !checking && setupStep !== 'ready' && (
          <PrimaryButton
            type='button'
            onClick={(): void => {
              openAgentSetupPage();
            }}
          >
            Continue setup
          </PrimaryButton>
        )}
      </Card>

      {enabled && (
        <>
          <SectionTitle>What agents may do</SectionTitle>
          <Card>
            <Setting
              title='Master account requests'
              hint='Agents can ask you to sign with your master account — any transaction, including package deployments.'
              control={(
                <Toggle
                  activated={policy.masterRequestsAllowed}
                  onToggle={settings.setMasterRequestsAllowed}
                />
              )}
            />
            <Divider />
            <Setting
              title='Script (vm/run) sessions'
              hint='Agents can run scripts with your account’s full authority. Scripts can call any realm — only the spend limit applies.'
              control={
                <Toggle activated={policy.vmRunAllowed} onToggle={settings.setVmRunAllowed} />
              }
            />
            <Divider />
            <Text type='body2Bold'>Max spend per session</Text>
            <InputRow>
              <DefaultInput
                value={maxSpendGnot}
                inputMode='decimal'
                error={maxSpendError !== null}
                onChange={(event): void => settings.changeMaxSpendGnot(event.target.value)}
              />
              <Unit>GNOT</Unit>
              <PrimaryButton
                type='button'
                disabled={!settings.maxSpendChanged}
                onClick={settings.saveMaxSpend}
              >
                Save
              </PrimaryButton>
            </InputRow>
            {maxSpendError && <Hint color={theme.red._5}>{maxSpendError}</Hint>}
            <Hint>
              $GNOT over the session’s whole lifetime, gas included. Tokens and NFTs are not counted.
            </Hint>
          </Card>
        </>
      )}

      <SectionTitle>Sessions</SectionTitle>
      <Card>
        <Hint color={!enabled && activeSessions > 0 ? theme.red._4 : undefined}>
          {sessionNoticeText(enabled, activeSessions)}
        </Hint>
        {masterAddress && (
          <SecondaryButton
            type='button'
            onClick={(): void => navigate(RoutePath.ManageSessions, { state: { masterAddress } })}
          >
            {activeSessions > 0 ? `Manage sessions (${activeSessions} active)` : 'Manage sessions'}
          </SecondaryButton>
        )}
      </Card>

      {errorMessage && <Hint color={theme.red._5}>{errorMessage}</Hint>}
      <BottomFixedButton onClick={goBack} />
    </Wrapper>
  );
};

const Setting = ({
  title,
  hint,
  control,
}: {
  title: string;
  hint: string;
  control: ReactNode;
}): JSX.Element => (
  <SettingBlock>
    <SettingHeader>
      <Text type='body2Bold'>{title}</Text>
      {control}
    </SettingHeader>
    <Hint>{hint}</Hint>
  </SettingBlock>
);

const Wrapper = styled.main`
  ${mixins.flex({ align: 'flex-start', justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  padding-top: 24px;
  padding-bottom: 103px;
  overflow-y: auto;
`;

const Card = styled.section`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  width: 100%;
  gap: 8px;
  margin-top: 16px;
  padding: 16px;
  border-radius: 18px;
  background-color: ${getTheme('neutral', '_9')};
  border: 1px solid ${getTheme('neutral', '_7')};
`;

const SectionTitle = styled.h2`
  ${fonts.body3Bold};
  margin-top: 24px;
  color: ${getTheme('neutral', '_3')};
`;

const SettingBlock = styled.div`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 4px;
`;

const SettingHeader = styled.div`
  ${mixins.flex({ direction: 'row', align: 'center', justify: 'space-between' })};
  width: 100%;
  gap: 12px;
`;

const StatusRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'center', justify: 'flex-start' })};
  gap: 6px;
`;

const StatusDot = styled.span`
  width: 8px;
  height: 8px;
  border-radius: 4px;
`;

const DocsLink = styled.button`
  ${fonts.body2Reg};
  padding: 0;
  color: ${getTheme('primary', '_6')};
  text-decoration: underline;
  cursor: pointer;
`;

const Hint = styled.p<{ color?: string }>`
  ${fonts.body3Reg};
  line-height: 18px;
  color: ${({ color, theme }): string => color ?? theme.neutral._3};
`;

const Divider = styled.hr`
  width: 100%;
  margin: 8px 0px;
  border: none;
  border-top: 1px solid ${getTheme('neutral', '_7')};
`;

const InputRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'center', justify: 'space-between' })};
  width: 100%;
  gap: 8px;
`;

const Unit = styled.span`
  ${fonts.body2Bold};
  color: ${getTheme('neutral', '_3')};
`;

const PrimaryButton = styled.button`
  flex-shrink: 0;
  padding: 10px 16px;
  border-radius: 18px;
  background-color: ${getTheme('primary', '_6')};
  color: ${getTheme('neutral', '_1')};
  ${fonts.body2Bold};
  cursor: pointer;
  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
`;

const SecondaryButton = styled(PrimaryButton)`
  background-color: ${getTheme('neutral', '_7')};
  &:hover {
    background-color: ${getTheme('neutral', 'b')};
  }
`;
