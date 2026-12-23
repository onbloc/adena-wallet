import { aiLastChatStore } from '@common/ai/ai-last-chat';
import { AiSuggestion } from '@common/ai/suggestions';
import { OfflineBanner } from '@components/atoms';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconName } from '@components/pages/ai/ai-icons';
import { AiLayout } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiPortfolio } from '@components/pages/ai/ai-portfolio';
import { AiRow } from '@components/pages/ai/ai-row';
import { useAi } from '@hooks/ai/use-ai';
import { useAiSuggestions } from '@hooks/ai/use-ai-suggestions';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import useAppNavigate from '@hooks/use-app-navigate';
import { useNetwork } from '@hooks/use-network';
import { useHomeLifecycle } from '@hooks/wallet/use-home-lifecycle';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { useQuery } from '@tanstack/react-query';
import { RoutePath } from '@types';
import React, { ReactElement, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';
import styled from 'styled-components';

const SUGGESTION_ICONS: Record<AiSuggestion['kind'], AiIconName> = {
  send: 'send',
  swap: 'swap',
  price: 'chart',
  deposit: 'deposit',
};

export const AiHome = (): ReactElement => {
  useHomeLifecycle();
  const { navigate } = useAppNavigate();
  const navigatePath = useNavigate();
  const { account, login } = useAi();
  const { currentNetwork } = useNetwork();
  const portfolio = useMainPortfolio();
  const gnot = useGnotQuote(portfolio);
  const suggestions = useAiSuggestions(portfolio, gnot);
  const [text, setText] = useState('');
  // Changing it moves the focus into the input after a suggestion filled it.
  const [filled, setFilled] = useState(0);
  const canChat = account !== null && login === 'ready';

  // Reads this device only; the AI service is not asked before the user does something.
  const { data: lastChat } = useQuery({
    queryKey: ['ai', account?.key, 'last-chat'],
    queryFn: async () => {
      const key = account?.key ?? '';
      const threadId = await aiLastChatStore.getThread(key);
      return threadId ? { threadId, runId: await aiLastChatStore.getRun(key, threadId) } : null;
    },
    enabled: account !== null,
    staleTime: 0,
  });

  // A second click before the chat screen shows must not send again.
  const startedRef = useRef(false);
  const startChat = (message: string, showPrice = false): void => {
    if (!account || !canChat || startedRef.current) return;
    account.session.startNew();
    if (account.session.send(message)) {
      startedRef.current = true;
      navigatePath(generatePath(RoutePath.AiChat, {}), { state: { showPrice } });
    }
  };

  const onClickSuggestion = (suggestion: AiSuggestion): void => {
    switch (suggestion.kind) {
      case 'send':
      case 'swap':
        setText(suggestion.prompt);
        setFilled(count => count + 1);
        break;
      case 'price':
        startChat(suggestion.message, true);
        break;
      case 'deposit':
        navigate(RoutePath.WalletSearch, { state: { type: 'deposit' } });
        break;
    }
  };

  // Without a chat the other suggestions lead nowhere.
  const shownSuggestions = suggestions.filter(({ kind }) => canChat || kind === 'deposit');

  return (
    <AiLayout networkName={currentNetwork.networkName}>
      <OfflineBanner />
      <Stack>
        <AiPortfolio
          portfolio={portfolio}
          onClickHistory={(): void => navigate(RoutePath.AiHistory)}
          historyDisabled={!account}
        />
        <AiLoginGate>
          <AiComposer
            key={filled}
            autoFocus={filled > 0}
            value={text}
            placeholder='Ask or tell Adena what to do'
            onChange={setText}
            onSend={startChat}
          />
        </AiLoginGate>
        {canChat && lastChat && (
          <AiRow
            icon='chat'
            title='Continue your last chat'
            description={lastChat.runId ? 'An answer was in progress' : undefined}
            onClick={(): void => {
              navigatePath(generatePath(RoutePath.AiChat, { threadId: lastChat.threadId }));
            }}
          />
        )}
        {shownSuggestions.map(suggestion => (
          <AiRow
            key={suggestion.kind}
            icon={SUGGESTION_ICONS[suggestion.kind]}
            title={suggestion.title}
            description={suggestion.description}
            onClick={(): void => onClickSuggestion(suggestion)}
          />
        ))}
      </Stack>
    </AiLayout>
  );
};

const Stack = styled.div`
  display: flex;
  flex-direction: column;
  gap: 8px;
`;
