import { AiSuggestion } from '@common/ai/suggestions';
import { OfflineBanner } from '@components/atoms';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconName } from '@components/pages/ai/ai-icons';
import { AiLayout } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiResumeCard } from '@components/pages/ai/ai-resume-card';
import { AiRow } from '@components/pages/ai/ai-row';
import { AiComposerNote, AiOutOfRunsCard, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { useAi } from '@hooks/ai/use-ai';
import { useAiResume } from '@hooks/ai/use-ai-resume';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useAiSuggestions } from '@hooks/ai/use-ai-suggestions';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import useAppNavigate from '@hooks/use-app-navigate';
import { useNetwork } from '@hooks/use-network';
import { useHomeLifecycle } from '@hooks/wallet/use-home-lifecycle';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import mixins from '@styles/mixins';
import { RouteParams, RoutePath } from '@types';
import React, { ReactElement, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import styled from 'styled-components';

const SUGGESTION_ICONS: Record<AiSuggestion['kind'], AiIconName> = {
  send: 'send',
  swap: 'swap',
  price: 'chart',
  deposit: 'deposit',
};
const MAX_SUGGESTIONS = 5;
const MAX_SUGGESTIONS_WITH_RESUME = 3;

export const AiHome = (): ReactElement => {
  useHomeLifecycle();
  const { navigate } = useAppNavigate();
  const navigatePath = useNavigate();
  const { account, login, setMode } = useAi();
  const { currentNetwork } = useNetwork();
  const portfolio = useMainPortfolio();
  const gnot = useGnotQuote(portfolio);
  const suggestions = useAiSuggestions(portfolio, gnot);
  const resume = useAiResume(account);
  const limits = useAiRunLimits(account);
  const [text, setText] = useState('');
  const outOfRuns = isOutOfRuns(limits);
  const canChat = account !== null && login === 'ready' && !outOfRuns;

  const openChat = (state: RouteParams[RoutePath.AiChat], threadId?: string): void => {
    navigatePath(generatePath(RoutePath.AiChat, { threadId }), { state });
  };

  // A second click before the chat screen shows must not send again.
  const startedRef = useRef(false);
  const startChat = (message: string, showPrice = false): void => {
    if (!account || !canChat || startedRef.current) return;
    account.session.startNew();
    if (account.session.send(message)) {
      startedRef.current = true;
      openChat({ showPrice });
    }
  };

  const onClickSuggestion = (suggestion: AiSuggestion): void => {
    if (suggestion.kind !== 'deposit') {
      startChat(suggestion.message, suggestion.kind === 'price');
      return;
    }
    if (!account) return;
    account.session.startNew();
    openChat({ deposit: { chain: suggestion.chain, symbols: suggestion.symbols } });
  };

  const shownSuggestions = suggestions
    // The wallet answers a deposit by itself; the rest needs the service.
    .filter(({ kind }) => canChat || (kind === 'deposit' && account !== null))
    .slice(0, resume ? MAX_SUGGESTIONS_WITH_RESUME : MAX_SUGGESTIONS);

  return (
    <AiLayout networkName={currentNetwork.networkName}>
      <OfflineBanner />
      <Stack>
        <AiPortfolio
          portfolio={portfolio}
          onClickHistory={(): void => navigate(RoutePath.AiHistory)}
          historyDisabled={!account}
        />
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
                    onSend={startChat}
                  />
                  <AiComposerNote limits={limits} />
                </Composer>
              )}
        </AiLoginGate>
        {shownSuggestions.length > 0 && (
          <Suggestions aria-label='Suggested for this wallet'>
            {shownSuggestions.map(suggestion => (
              <AiRow
                key={suggestion.title}
                icon={SUGGESTION_ICONS[suggestion.kind]}
                title={suggestion.title}
                description={suggestion.description}
                onClick={(): void => onClickSuggestion(suggestion)}
              />
            ))}
          </Suggestions>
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

const Suggestions = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
`;
