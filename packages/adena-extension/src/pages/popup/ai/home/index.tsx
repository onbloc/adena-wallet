import { isAiTab, openAiTab } from '@common/ai/ai-tab';
import { AiSuggestion } from '@common/ai/suggestions';
import { OfflineBanner } from '@components/atoms';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { suggestionIcon } from '@components/pages/ai/ai-icons';
import { AiLabel, AiLayout } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiResumeCard } from '@components/pages/ai/ai-resume-card';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiComposerNote, AiOutOfRunsCard, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { AiRunningSchedules } from '@components/pages/ai/ai-running-schedules';
import { useAi } from '@hooks/ai/use-ai';
import { useAiRecentChats } from '@hooks/ai/use-ai-recent-chats';
import { useAiResume } from '@hooks/ai/use-ai-resume';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useAiSuggestions } from '@hooks/ai/use-ai-suggestions';
import { useAiTabHandoff } from '@hooks/ai/use-ai-tab-handoff';
import useAppNavigate from '@hooks/use-app-navigate';
import { useNetwork } from '@hooks/use-network';
import { useHomeLifecycle } from '@hooks/wallet/use-home-lifecycle';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import mixins from '@styles/mixins';
import { RouteParams, RoutePath } from '@types';
import React, { ReactElement, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import styled from 'styled-components';

const MAX_SUGGESTIONS = 5;
const MAX_SUGGESTIONS_WITH_RESUME = 3;

export const AiHome = (): ReactElement => {
  useHomeLifecycle();
  const { navigate } = useAppNavigate();
  const navigatePath = useNavigate();
  const { account, login, setMode } = useAi();
  const { currentNetwork } = useNetwork();
  const portfolio = useMainPortfolio();
  const resume = useAiResume(account);
  const recent = useAiRecentChats(account, resume?.threadId);
  const limits = useAiRunLimits(account);
  const [text, setText] = useState('');
  useAiTabHandoff(account, handoff => setText(current => current || handoff.text));
  const onOpenPage = (): void => {
    if (!account) return;
    openAiTab({ accountKey: account.key, path: RoutePath.Wallet, text }).catch(console.warn);
  };
  const outOfRuns = isOutOfRuns(limits);
  const canChat = account !== null && login === 'ready' && !outOfRuns;
  const suggestions = useAiSuggestions(account, {
    portfolio,
    canChat,
    max: resume ? MAX_SUGGESTIONS_WITH_RESUME : MAX_SUGGESTIONS,
  });

  const openChat = (state: RouteParams[RoutePath.AiChat], threadId?: string): void => {
    navigatePath(generatePath(RoutePath.AiChat, { threadId }), { state });
  };

  // A second click before the chat screen shows must not send again.
  const startedRef = useRef(false);
  const startChat = (message: string, { showPrice = false, typed = false, confirmed = false } = {}): void => {
    if (!account || !canChat || startedRef.current) return;
    account.session.startNew();
    if (account.session.send(message, { typed, confirmed })) {
      startedRef.current = true;
      openChat({ showPrice });
    }
  };

  const onClickSuggestion = (suggestion: AiSuggestion): void => {
    if (suggestion.kind !== 'deposit') {
      startChat(suggestion.prompt, { showPrice: suggestion.showPrice });
      return;
    }
    if (!account) return;
    account.session.startNew();
    openChat({ deposit: { chain: suggestion.chain, symbols: suggestion.symbols } });
  };

  return (
    <AiLayout networkName={currentNetwork.networkName}>
      <OfflineBanner />
      <Stack>
        <AiPortfolio
          portfolio={portfolio}
          onClickHistory={(): void => navigate(RoutePath.AiHistory)}
          historyDisabled={!account}
        />
        <AiRunningSchedules />
        {resume && (
          <AiResumeCard
            state={resume.state}
            request={resume.request}
            onResume={(): void => openChat(null, resume.threadId)}
            onDismiss={resume.dismiss}
          />
        )}
        <AiLoginGate>
          {outOfRuns
            ? (
                <AiOutOfRunsCard
                  limits={limits}
                  onClickWallet={(): void => {
                    setMode(false).catch(console.warn);
                  }}
                />
              )
            : (
                <Composer>
                  <AiComposer
                    value={text}
                    placeholder='Ask or tell Adena what to do'
                    onChange={setText}
                    onSend={(message, confirmed): void => startChat(message, { typed: true, confirmed })}
                    onOpenPage={isAiTab() ? undefined : onOpenPage}
                  />
                  <AiComposerNote limits={limits} />
                </Composer>
              )}
        </AiLoginGate>
        {recent.chats.length > 0 && (
          <Rows aria-label='Recent chats'>
            <AiLabel as='h2'>Recent</AiLabel>
            {recent.chats.map(chat => (
              <AiRow
                key={chat.id}
                icon='chat'
                title={chat.title || 'Untitled chat'}
                description={chat.isRunning ? 'Answering...' : undefined}
                onClick={(): void => openChat(null, chat.id)}
              />
            ))}
          </Rows>
        )}
        {/* A suggestion sends at once, so it must not move under a click when the chats arrive. */}
        {!recent.loading && suggestions.length > 0 && (
          <Rows aria-label='Suggested for this wallet'>
            {suggestions.map((suggestion, index) => (
              <AiRow
                key={index}
                icon={suggestionIcon(suggestion.icon)}
                title={suggestion.title}
                description={suggestion.description}
                onClick={(): void => onClickSuggestion(suggestion)}
              />
            ))}
          </Rows>
        )}
      </Stack>
    </AiLayout>
  );
};

const Stack = styled.div`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 12px;
`;

const Composer = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;

const Rows = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;

  h2 {
    padding: 0 2px;
  }
`;
