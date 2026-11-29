import { WALLET_LOCKED_QUERY_KEY } from '@common/constants/query-key.constant';
import {
  AGENT_HOST_INSTALL_COMMAND,
  AgentSetupStep,
  agentSetupStepOf,
  hostBusyText,
  requestAgentHostReconnect,
  restartAdenaForAgentSetup,
} from '@common/utils/agent-connection';
import { closeCurrentSurface } from '@common/utils/browser-utils';
import { Row, View, WebButton, WebErrorText, WebInput, WebMain, WebText } from '@components/atoms';
import Toggle from '@components/atoms/toggle';
import { WebCopyButton } from '@components/atoms/web-copy-button';
import { useAgentConnectionSettings } from '@hooks/certify/use-agent-connection-settings';
import { useAdenaContext, useWalletContext } from '@hooks/use-context';
import useLink from '@hooks/use-link';
import { useWallet } from '@hooks/use-wallet';
import { getTheme } from '@styles/theme';
import { useQueryClient } from '@tanstack/react-query';
import React, { ReactElement, ReactNode, useCallback, useEffect, useState } from 'react';
import styled, { useTheme } from 'styled-components';

// The host has no way to tell Adena it was installed, so the page keeps asking.
const HOST_RETRY_INTERVAL_MS = 3_000;

type StepState = 'done' | 'current' | 'pending';

const SETUP_STEPS: { title: string; steps: AgentSetupStep[] }[] = [
  { title: 'Allow the agent connection', steps: ['allow', 'restart'] },
  { title: 'Install the Adena agent host', steps: ['host_busy', 'install_host'] },
  { title: 'Unlock Adena', steps: ['unlock'] },
];

const STEP_ORDER: AgentSetupStep[] = [
  'create_wallet',
  'allow',
  'restart',
  'host_busy',
  'install_host',
  'unlock',
  'ready',
];

const stepStateOf = (current: AgentSetupStep, steps: AgentSetupStep[]): StepState => {
  if (steps.includes(current)) {
    return 'current';
  }
  const currentIndex = STEP_ORDER.indexOf(current);
  return steps.every(step => STEP_ORDER.indexOf(step) < currentIndex) ? 'done' : 'pending';
};

const AgentSetupScreen = (): ReactElement => {
  const theme = useTheme();
  const { openRegister } = useLink();
  const { walletService } = useAdenaContext();
  const { initWallet } = useWalletContext();
  const queryClient = useQueryClient();
  const { existWallet, lockedWallet, isLoadingExistWallet, isLoadingLockedWallet } = useWallet();
  const settings = useAgentConnectionSettings();
  const { enabled, permitted, status, policy, reloadPolicy } = settings;

  const step = agentSetupStepOf({
    hasWallet: existWallet === true,
    enabled,
    permitted,
    locked: lockedWallet !== false,
    status,
  });

  // Unlocking elsewhere (the popup, a connection approval) shows up here too.
  useEffect(() => {
    const onChanged = (_: unknown, areaName: string): void => {
      if (areaName === 'session') {
        queryClient.invalidateQueries({ queryKey: [WALLET_LOCKED_QUERY_KEY] });
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    return (): void => chrome.storage.onChanged.removeListener(onChanged);
  }, [queryClient]);

  useEffect(() => {
    if (lockedWallet === false) {
      reloadPolicy();
    }
  }, [lockedWallet, reloadPolicy]);

  useEffect(() => {
    if (step !== 'install_host') {
      return;
    }
    requestAgentHostReconnect();
    const timer = window.setInterval(requestAgentHostReconnect, HOST_RETRY_INTERVAL_MS);
    return (): void => window.clearInterval(timer);
  }, [step]);

  if (!settings.loaded || isLoadingExistWallet || isLoadingLockedWallet) {
    return <WebMain />;
  }

  const renderStepBody = (): ReactNode => {
    switch (step) {
      case 'allow':
        return (
          <AllowStep onAllow={settings.enable} errorMessage={settings.errorMessage} />
        );
      case 'restart':
        return <RestartStep />;
      case 'host_busy':
        return (
          <StepBody>
            <WebText type='body5' color={theme.webWarning._100}>
              {status ? hostBusyText(status) : ''}
            </WebText>
            <WebButton
              figure='secondary'
              size='small'
              text='Check again'
              onClick={requestAgentHostReconnect}
            />
          </StepBody>
        );
      case 'install_host':
        return <InstallHostStep error={status?.error} />;
      case 'unlock':
        return (
          <UnlockStep
            unlock={async (password: string): Promise<boolean> => {
              if (!(await walletService.equalsPassword(password))) {
                return false;
              }
              await walletService.updatePassword(password);
              await initWallet();
              return true;
            }}
          />
        );
      default:
        return null;
    }
  };

  if (step === 'create_wallet') {
    return (
      <WebMain width='480px'>
        <SetupIntro />
        <StepBody>
          <WebText type='body4' color={theme.webNeutral._500}>
            Create or import a wallet in Adena first, then open this page again from Settings &gt;
            Security &amp; Privacy &gt; AI Agent Connection.
          </WebText>
          <WebButton
            figure='primary'
            size='full'
            text='Create or import a wallet'
            onClick={(): void => openRegister()}
          />
        </StepBody>
      </WebMain>
    );
  }

  return (
    <WebMain width='480px' spacing={160}>
      <SetupIntro />
      <View style={{ rowGap: 12, width: '100%' }}>
        {SETUP_STEPS.map(({ title, steps }, index) => {
          const state = stepStateOf(step, steps);
          return (
            <StepCard key={title} state={state}>
              <Row style={{ columnGap: 12, alignItems: 'center' }}>
                <StepBadge state={state}>{state === 'done' ? '✓' : index + 1}</StepBadge>
                <WebText
                  type='title5'
                  color={state === 'pending' ? theme.webNeutral._600 : theme.webNeutral._100}
                >
                  {title}
                </WebText>
              </Row>
              {state === 'current' && renderStepBody()}
            </StepCard>
          );
        })}
      </View>

      {step === 'ready' && (
        <>
          <PolicySettings settings={settings} policy={policy} />
          <StepCard state='current'>
            <WebText type='title5'>Connect your AI agent</WebText>
            <WebText type='body5' color={theme.webNeutral._500}>
              Adena is ready. Ask your AI agent to connect to your Adena wallet (connect_wallet);
              Adena opens a popup for you to approve it. You can change these settings later in
              Settings &gt; Security &amp; Privacy &gt; AI Agent Connection.
            </WebText>
            <WebButton figure='primary' size='full' text='Done' onClick={closeCurrentSurface} />
          </StepCard>
        </>
      )}
    </WebMain>
  );
};

const SetupIntro = (): ReactElement => {
  const theme = useTheme();
  return (
    <View style={{ rowGap: 8, width: '100%' }}>
      <WebText type='headline3'>Connect AI agents to Adena</WebText>
      <WebText type='body4' color={theme.webNeutral._500}>
        AI agents on this computer reach Adena through the Adena agent host. They can only act
        through session accounts you approve, and your keys never leave Adena.
      </WebText>
    </View>
  );
};

const AllowStep = ({
  onAllow,
  errorMessage,
}: {
  onAllow: () => Promise<boolean>;
  errorMessage: string | null;
}): ReactElement => {
  const theme = useTheme();
  return (
    <StepBody>
      <WebText type='body5' color={theme.webNeutral._500}>
        Your browser asks whether Adena may communicate with cooperating native applications. Allow
        it so Adena can talk to the agent host.
      </WebText>
      <WebButton figure='primary' size='full' text='Allow' onClick={onAllow} />
      {errorMessage && <WebErrorText text={errorMessage} />}
    </StepBody>
  );
};

const RestartStep = (): ReactElement => {
  const theme = useTheme();
  return (
    <StepBody>
      <WebText type='body5' color={theme.webNeutral._500}>
        Adena has to restart once to start using the new permission. This page opens again by
        itself, and you will unlock Adena afterwards.
      </WebText>
      <WebButton
        figure='primary'
        size='full'
        text='Restart Adena'
        onClick={restartAdenaForAgentSetup}
      />
    </StepBody>
  );
};

const InstallHostStep = ({ error }: { error?: string }): ReactElement => {
  const theme = useTheme();
  return (
    <StepBody>
      <WebText type='body5' color={theme.webNeutral._500}>
        Ask your AI agent to connect to Adena; it installs the agent host by itself. You can also
        install it from a terminal:
      </WebText>
      <Row style={{ columnGap: 8, width: '100%' }}>
        <CommandBox>{AGENT_HOST_INSTALL_COMMAND}</CommandBox>
        <WebCopyButton width={80} copyText={AGENT_HOST_INSTALL_COMMAND} />
      </Row>
      <WebText type='body6' color={theme.webNeutral._600}>
        {`Waiting for the agent host…${error ? ` (${error})` : ''}`}
      </WebText>
    </StepBody>
  );
};

const UnlockStep = ({
  unlock,
}: {
  unlock: (password: string) => Promise<boolean>;
}): ReactElement => {
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [failed, setFailed] = useState(false);

  const onUnlock = useCallback(async () => {
    if (!password) {
      return;
    }
    const unlocked = await unlock(password).catch(() => false);
    setFailed(!unlocked);
    if (unlocked) {
      setPassword('');
    }
  }, [password, unlock]);

  return (
    <StepBody>
      <WebText type='body5' color={theme.webNeutral._500}>
        Unlock Adena to choose what agents may do.
      </WebText>
      <WebInput
        type='password'
        width='100%'
        placeholder='Password'
        value={password}
        error={failed}
        onChange={(event): void => {
          setPassword(event.target.value);
          setFailed(false);
        }}
        onKeyDown={(event): void => {
          if (event.key === 'Enter') {
            onUnlock();
          }
        }}
      />
      {failed && <WebErrorText text='Invalid password' />}
      <WebButton
        figure='primary'
        size='full'
        text='Unlock'
        disabled={!password}
        onClick={onUnlock}
      />
    </StepBody>
  );
};

const PolicySettings = ({
  settings,
  policy,
}: {
  settings: ReturnType<typeof useAgentConnectionSettings>;
  policy: ReturnType<typeof useAgentConnectionSettings>['policy'];
}): ReactElement => {
  const theme = useTheme();
  return (
    <StepCard state='current'>
      <WebText type='title5'>Choose what agents may do</WebText>
      <SettingRow
        title='Allow master account requests'
        description='Agents may ask you to approve and sign transactions with your account directly, including package deployments. When off, agents can only act through session accounts you approve.'
        activated={policy.masterRequestsAllowed}
        onToggle={settings.setMasterRequestsAllowed}
      />
      <SettingRow
        title='Allow script (vm/run) sessions'
        description='Agents may ask for sessions that run their own code. That code acts as you and can call any realm, including moving tokens and NFTs the spend limit does not cover.'
        activated={policy.vmRunAllowed}
        onToggle={settings.setVmRunAllowed}
      />
      <View style={{ rowGap: 8, width: '100%' }}>
        <WebText type='title6'>Maximum session spend limit (GNOT)</WebText>
        <Row style={{ columnGap: 8, width: '100%' }}>
          <WebInput
            width='100%'
            inputMode='decimal'
            value={settings.maxSpendGnot}
            error={settings.maxSpendError !== null}
            onChange={(event): void => settings.changeMaxSpendGnot(event.target.value)}
          />
          <WebButton
            figure='secondary'
            size='small'
            text='Save'
            disabled={!settings.maxSpendChanged}
            onClick={settings.saveMaxSpend}
          />
        </Row>
        {settings.maxSpendError && <WebErrorText text={settings.maxSpendError} />}
        <WebText type='body6' color={theme.webNeutral._600}>
          The most GNOT one session can spend over its whole lifetime, gas fees included.
        </WebText>
      </View>
      {settings.errorMessage && <WebErrorText text={settings.errorMessage} />}
    </StepCard>
  );
};

const SettingRow = ({
  title,
  description,
  activated,
  onToggle,
}: {
  title: string;
  description: string;
  activated: boolean;
  onToggle: (activated: boolean) => void;
}): ReactElement => {
  const theme = useTheme();
  return (
    <View style={{ rowGap: 4, width: '100%' }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
        <WebText type='title6'>{title}</WebText>
        <Toggle activated={activated} onToggle={onToggle} />
      </Row>
      <WebText type='body6' color={theme.webNeutral._600}>
        {description}
      </WebText>
    </View>
  );
};

const StepCard = styled(View).withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'state',
})<{ state: StepState }>`
  width: 100%;
  row-gap: 16px;
  padding: 20px;
  border-radius: 16px;
  border: 1px solid
    ${({ state, theme }): string =>
      state === 'current' ? theme.webNeutral._700 : theme.webNeutral._800};
  background: ${getTheme('webInput', '_100')};
`;

const StepBadge = styled.span.withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'state',
})<{ state: StepState }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
  color: ${getTheme('webNeutral', '_0')};
  background: ${({ state, theme }): string =>
    state === 'done'
      ? theme.webSuccess._200
      : state === 'current'
        ? theme.webPrimary._100
        : theme.webNeutral._800};
`;

const StepBody = styled(View)`
  width: 100%;
  row-gap: 12px;
`;

const CommandBox = styled.code`
  flex: 1;
  padding: 10px 12px;
  border-radius: 8px;
  background: ${getTheme('webNeutral', '_900')};
  color: ${getTheme('webNeutral', '_200')};
  font-family: monospace;
  font-size: 13px;
  user-select: all;
`;

export default AgentSetupScreen;
