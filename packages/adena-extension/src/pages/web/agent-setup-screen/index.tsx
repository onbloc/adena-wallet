import IconCheck from '@assets/web/web-check-circle.svg';
import {
  AGENT_CLIENTS,
  AGENT_SETUP_GUIDE_URL,
  AgentClientId,
  AgentHostInstallGuide,
  AgentHostProblem,
  agentSetupCommandOf,
  agentSetupPromptOf,
  AgentSetupStep,
  agentSetupStepOf,
  DEFAULT_AGENT_CLIENT,
  hostBusyText,
  hostProblemOf,
  readAgentHostInstallGuide,
  requestAgentHostReconnect,
  restartAdenaForAgentSetup,
} from '@common/utils/agent-connection';
import { closeCurrentSurface } from '@common/utils/browser-utils';
import { Row, View, WebButton, WebErrorText, WebImg, WebMain, WebText } from '@components/atoms';
import { WebCopyButton } from '@components/atoms/web-copy-button';
import { useAgentConnectionSettings } from '@hooks/certify/use-agent-connection-settings';
import useLink from '@hooks/use-link';
import { useWallet } from '@hooks/use-wallet';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode, useEffect, useState } from 'react';
import styled, { useTheme } from 'styled-components';

// The host has no way to tell Adena it was installed, so the page keeps asking.
const HOST_RETRY_INTERVAL_MS = 3_000;

type StepState = 'done' | 'current' | 'pending';

const SETUP_STEPS: { title: string; steps: AgentSetupStep[] }[] = [
  { title: 'Allow Adena to talk to the agent host', steps: ['allow', 'restart'] },
  { title: 'Connect the agent host', steps: ['host_busy', 'install_host'] },
];

const STEP_ORDER: AgentSetupStep[] = [
  'create_wallet',
  'allow',
  'restart',
  'host_busy',
  'install_host',
  'ready',
];

const stepStateOf = (current: AgentSetupStep, steps: AgentSetupStep[]): StepState => {
  if (steps.includes(current)) {
    return 'current';
  }
  const currentIndex = STEP_ORDER.indexOf(current);
  return steps.every(step => STEP_ORDER.indexOf(step) < currentIndex) ? 'done' : 'pending';
};

const SETTINGS_PATH = 'Settings → AI Agent Connection';

const AgentSetupScreen = (): ReactElement => {
  const theme = useTheme();
  const { openRegister, openLink } = useLink();
  const { existWallet, isLoadingExistWallet } = useWallet();
  const { loaded, enabled, permitted, status, errorMessage, enable } = useAgentConnectionSettings();
  const [installGuide, setInstallGuide] = useState<AgentHostInstallGuide | null>(null);
  const [client, setClient] = useState<AgentClientId>(DEFAULT_AGENT_CLIENT);

  useEffect(() => {
    readAgentHostInstallGuide().then(setInstallGuide);
  }, []);

  const step = agentSetupStepOf({ hasWallet: existWallet === true, enabled, permitted, status });

  useEffect(() => {
    if (step !== 'install_host') {
      return;
    }
    requestAgentHostReconnect();
    const timer = window.setInterval(requestAgentHostReconnect, HOST_RETRY_INTERVAL_MS);
    return (): void => window.clearInterval(timer);
  }, [step]);

  if (!loaded || isLoadingExistWallet) {
    return <WebMain />;
  }

  if (step === 'create_wallet') {
    return (
      <WebMain width='520px'>
        <SetupIntro />
        <Card>
          <Lead>You need an Adena wallet first.</Lead>
          <Hint>{`After creating one, come back from ${SETTINGS_PATH}.`}</Hint>
          <WebButton
            figure='primary'
            size='full'
            text='Create or import a wallet'
            onClick={(): void => openRegister()}
          />
        </Card>
      </WebMain>
    );
  }

  const hostProblem = hostProblemOf(status?.error);

  const renderStepBody = (): ReactNode => {
    switch (step) {
      case 'allow':
        return (
          <>
            <Lead>Your browser will ask for permission to communicate with native applications.</Lead>
            <WebButton figure='primary' size='full' text='Allow' onClick={enable} />
            {errorMessage && <WebErrorText text={errorMessage} />}
          </>
        );
      case 'restart':
        return (
          <>
            <Lead>Adena needs one restart to use the permission.</Lead>
            <Hint>This page opens again by itself.</Hint>
            <WebButton
              figure='primary'
              size='full'
              text='Restart Adena'
              onClick={restartAdenaForAgentSetup}
            />
          </>
        );
      case 'host_busy':
        return (
          <>
            <Notice>{status ? hostBusyText(status) : ''}</Notice>
            <WebButton
              figure='secondary'
              size='full'
              text='Check again'
              onClick={requestAgentHostReconnect}
            />
          </>
        );
      case 'install_host':
        return (
          <>
            <HostProblem
              problem={hostProblem}
              error={status?.error}
              extensionId={installGuide?.extensionId ?? null}
            />
            {installGuide && <InstallGuide guide={installGuide} />}
            <WebButton
              figure='tertiary'
              size='small'
              text='Setup guide'
              onClick={(): void => openLink(AGENT_SETUP_GUIDE_URL)}
            />
          </>
        );
      default:
        return null;
    }
  };

  return (
    <WebMain width='520px' spacing={160}>
      <SetupIntro />
      <View style={{ rowGap: 12, width: '100%' }}>
        {SETUP_STEPS.map(({ title, steps }, index) => {
          const state = stepStateOf(step, steps);
          return (
            <Card key={title} state={state}>
              <Row style={{ columnGap: 12, alignItems: 'center' }}>
                <StepBadge state={state}>{state === 'done' ? '✓' : index + 1}</StepBadge>
                <WebText
                  type='title4'
                  color={state === 'pending' ? theme.webNeutral._600 : theme.webNeutral._100}
                >
                  {title}
                </WebText>
              </Row>
              {state === 'current' && <StepBody>{renderStepBody()}</StepBody>}
            </Card>
          );
        })}
      </View>

      {step === 'ready' && (
        <Card state='current'>
          <Row style={{ columnGap: 12, alignItems: 'center' }}>
            <WebImg src={IconCheck} size={28} />
            <WebText type='title2'>You&apos;re all set</WebText>
          </Row>
          <Lead>
            The agent host is connected. Next, ask your AI agent to connect to your Adena wallet,
            and approve the connection in the Adena popup. Unlock Adena first if it is locked.
          </Lead>
          {installGuide && (
            <InfoBox>
              <WebText type='title5'>Add Adena to an AI agent</WebText>
              <AgentClientPicker selected={client} onSelect={setClient} />
              <CommandBlock commands={[agentSetupCommandOf(installGuide, client)]} />
            </InfoBox>
          )}
          <InfoBox>
            <WebText type='title5'>Agent permissions</WebText>
            <Hint>
              {`To change what agents may do (master account requests, script sessions, spend limit), open the Adena popup and go to ${SETTINGS_PATH}.`}
            </Hint>
          </InfoBox>
          <WebButton figure='primary' size='full' text='Done' onClick={closeCurrentSurface} />
        </Card>
      )}
    </WebMain>
  );
};

// Tells apart the host not being installed, this build not being allowed,
// and no answer yet.
const HostProblem = ({
  problem,
  error,
  extensionId,
}: {
  problem: AgentHostProblem;
  error: string | undefined;
  extensionId: string | null;
}): ReactElement => {
  const theme = useTheme();
  switch (problem) {
    case 'not_installed':
      return (
        <Notice>
          The agent host is not installed for this browser yet. Run the setup below; this page
          connects by itself once it is done.
        </Notice>
      );
    case 'not_allowed':
      return (
        <Notice>
          {'The agent host is installed but does not allow this Adena build'
            + (extensionId ? ` (extension id ${extensionId})` : '')
            + '. Run the setup below to allow it.'}
        </Notice>
      );
    case 'other':
      return <Notice>{error ?? ''}</Notice>;
    default:
      return (
        <Row style={{ columnGap: 8, alignItems: 'center' }}>
          <PulseDot />
          <WebText type='body5' color={theme.webNeutral._400}>
            Waiting for the agent host…
          </WebText>
        </Row>
      );
  }
};

type InstallTab = 'self' | 'agent';

const InstallGuide = ({ guide }: { guide: AgentHostInstallGuide }): ReactElement => {
  const [tab, setTab] = useState<InstallTab>('self');
  return (
    <>
      <Hint>
        {(guide.extensionId
          ? `Development build, extension id ${guide.extensionId}. `
          : 'Store build. ')
        + `Package: @adena-wallet/mcp@${guide.channel}.`}
      </Hint>
      <Tabs role='tablist' aria-label='How to install'>
        <TabButton
          type='button'
          role='tab'
          aria-selected={tab === 'self'}
          selected={tab === 'self'}
          onClick={(): void => setTab('self')}
        >
          Install it yourself
        </TabButton>
        <TabButton
          type='button'
          role='tab'
          aria-selected={tab === 'agent'}
          selected={tab === 'agent'}
          onClick={(): void => setTab('agent')}
        >
          Ask your AI agent
        </TabButton>
      </Tabs>
      {tab === 'self'
        ? (
            <>
              <Hint>
                Run this in a terminal. It installs the host and adds Adena to the AI agents it finds.
              </Hint>
              <CommandBlock commands={[agentSetupCommandOf(guide)]} />
              {guide.extensionId && (
                <Hint>
                  This build stays allowed after later setup runs and updates.
                </Hint>
              )}
            </>
          )
        : (
            <>
              <Hint>
                Paste this to your AI agent. It runs the setup, but only you can unlock Adena and
                approve the connection here.
              </Hint>
              <CommandBlock commands={[agentSetupPromptOf(guide)]} />
            </>
          )}
    </>
  );
};

const AgentClientPicker = ({
  selected,
  onSelect,
}: {
  selected: AgentClientId;
  onSelect: (client: AgentClientId) => void;
}): ReactElement => (
  <ClientPicker role='radiogroup' aria-label='AI agent'>
    {AGENT_CLIENTS.map(option => (
      <ClientOption
        key={option.id}
        type='button'
        role='radio'
        aria-checked={option.id === selected}
        selected={option.id === selected}
        onClick={(): void => onSelect(option.id)}
      >
        <span className='name'>{option.name}</span>
        <span className='vendor'>{option.vendor}</span>
      </ClientOption>
    ))}
  </ClientPicker>
);

const CommandBlock = ({ commands }: { commands: string[] }): ReactElement => {
  const text = commands.join('\n');
  return (
    <Row style={{ columnGap: 8, width: '100%', alignItems: 'flex-start' }}>
      <CommandBox>{text}</CommandBox>
      {/* A new command gets a fresh button, so a recent copy never blocks it. */}
      <WebCopyButton key={text} width={80} copyText={text} />
    </Row>
  );
};

const SetupIntro = (): ReactElement => {
  const theme = useTheme();
  return (
    <View style={{ rowGap: 8, width: '100%' }}>
      <WebText type='headline4'>Connect AI agents to Adena</WebText>
      <WebText type='body4' color={theme.webNeutral._400}>
        Agents act only through sessions you approve. Your keys never leave Adena.
      </WebText>
    </View>
  );
};

const Lead = ({ children }: { children: string }): ReactElement => {
  const theme = useTheme();
  return (
    <WebText type='body4' color={theme.webNeutral._200}>
      {children}
    </WebText>
  );
};

const Hint = ({ children }: { children: string }): ReactElement => {
  const theme = useTheme();
  return (
    <WebText type='body5' color={theme.webNeutral._400}>
      {children}
    </WebText>
  );
};

const Notice = ({ children }: { children: string }): ReactElement => {
  const theme = useTheme();
  return (
    <WarningBox>
      <WebText type='body5' color={theme.webWarning._100}>
        {children}
      </WebText>
    </WarningBox>
  );
};

const Card = styled(View).withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'state',
})<{ state?: StepState }>`
  width: 100%;
  row-gap: 16px;
  padding: 24px;
  border-radius: 16px;
  border: 1px solid
    ${({ state, theme }): string =>
      state === 'current' ? theme.webPrimary._100 : theme.webNeutral._800};
  background: ${getTheme('webInput', '_100')};
  opacity: ${({ state }): number => (state === 'pending' ? 0.6 : 1)};
`;

const StepBadge = styled.span.withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'state',
})<{ state: StepState }>`
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 600;
  color: ${({ state, theme }): string =>
    state === 'done' ? theme.webSuccess._100 : theme.webNeutral._0};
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
  padding-left: 40px;
`;

const InfoBox = styled(View)`
  width: 100%;
  row-gap: 6px;
  padding: 16px;
  border-radius: 12px;
  background: ${getTheme('webNeutral', '_900')};
`;

const WarningBox = styled(View)`
  width: 100%;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid ${getTheme('webWarning', '_100')}29;
  background: ${getTheme('webWarning', '_100')}14;
`;

const CommandBox = styled.code`
  flex: 1;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 8px;
  background: ${getTheme('webNeutral', '_900')};
  color: ${getTheme('webNeutral', '_100')};
  font-family: monospace;
  font-size: 14px;
  line-height: 22px;
  white-space: pre;
  overflow-x: auto;
  user-select: all;
`;

const Tabs = styled.div`
  display: flex;
  width: 100%;
  column-gap: 8px;
`;

const TabButton = styled.button.withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'selected',
})<{ selected: boolean }>`
  flex: 1;
  padding: 8px 12px;
  border-radius: 10px;
  border: 1px solid
    ${({ selected, theme }): string => (selected ? theme.webPrimary._100 : theme.webNeutral._800)};
  background: ${({ selected, theme }): string =>
    selected ? `${theme.webPrimary._100}1f` : theme.webNeutral._900};
  color: ${getTheme('webNeutral', '_100')};
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
`;

const ClientPicker = styled.div`
  display: flex;
  width: 100%;
  column-gap: 8px;
`;

const ClientOption = styled.button.withConfig({
  shouldForwardProp: (prop): boolean => prop !== 'selected',
})<{ selected: boolean }>`
  display: flex;
  flex: 1;
  flex-direction: column;
  row-gap: 2px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid
    ${({ selected, theme }): string => (selected ? theme.webPrimary._100 : theme.webNeutral._800)};
  background: ${({ selected, theme }): string =>
    selected ? `${theme.webPrimary._100}1f` : theme.webNeutral._900};
  text-align: left;
  cursor: pointer;

  .name {
    color: ${getTheme('webNeutral', '_100')};
    font-size: 14px;
    font-weight: 600;
  }

  .vendor {
    color: ${getTheme('webNeutral', '_400')};
    font-size: 12px;
  }
`;

const PulseDot = styled.span`
  width: 8px;
  height: 8px;
  border-radius: 4px;
  background: ${getTheme('webWarning', '_100')};
  animation: pulse 1.2s ease-in-out infinite;

  @keyframes pulse {
    50% {
      opacity: 0.3;
    }
  }
`;

export default AgentSetupScreen;
