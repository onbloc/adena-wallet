import type { TransactionRequest } from '@adena-wallet/ai-sdk';
import { aiActivityId } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiIconButton, AiLayout, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiMessages } from '@components/pages/ai/ai-messages';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiProposalCard } from '@components/pages/ai/ai-proposal-card';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useChatSession } from '@hooks/ai/use-chat-session';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import useAppNavigate from '@hooks/use-app-navigate';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useEffect, useRef, useState } from 'react';
import { generatePath, useNavigate, useParams } from 'react-router';
import styled from 'styled-components';

// Closer to the end than this keeps following the answer.
const FOLLOW_DISTANCE = 80;

export const AiChat = (): ReactElement => (
  <AiAccountRoute>{account => <AiChatView account={account} />}</AiAccountRoute>
);

const AiChatView = ({ account: { ai, identity, session } }: { account: AiAccount }): ReactElement => {
  const { threadId: routeThreadId } = useParams<{ threadId: string }>();
  const { navigate, params } = useAppNavigate<RoutePath.AiChat>();
  const navigatePath = useNavigate();
  const { currentNetwork } = useNetwork();
  const { login } = useAi();
  const { threadId, messages, status, canStop, error, incomplete, unsentText, maybeSent } = useChatSession(session);
  const { openScannerLink } = useLink();
  const activities = useAiActivities(identity);
  const [text, setText] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const answering = status === 'answering' || status === 'reconnecting';
  const showPrice = params?.showPrice === true;

  useEffect(() => {
    if (routeThreadId && login === 'ready') session.open(routeThreadId).catch(console.warn);
  }, [routeThreadId, login, session]);

  // The first message creates the thread; its id then joins the URL.
  useEffect(() => {
    if (!routeThreadId && threadId) {
      navigatePath(generatePath(RoutePath.AiChat, { threadId }), { replace: true, state: params });
    }
  }, [routeThreadId, threadId]);

  useEffect(() => {
    if (unsentText === null) return;
    setText(current => current || unsentText);
    session.clearUnsentText();
  }, [unsentText, session]);

  const lastMessage = messages[messages.length - 1];
  const sentByUser = lastMessage?.kind === 'user';
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const distance = body.scrollHeight - body.scrollTop - body.clientHeight;
    if (sentByUser || distance < FOLLOW_DISTANCE + body.clientHeight / 2) body.scrollTop = body.scrollHeight;
  }, [messages, sentByUser]);

  const onNew = (): void => {
    session.startNew();
    setText('');
    navigatePath(generatePath(RoutePath.AiChat, {}), { replace: true, state: null });
  };

  // The only place an action runs, and only for the user's click.
  const onReview = async (request: TransactionRequest): Promise<void> => {
    await ai.execute(identity, { name: 'requestTransaction', version: 1, params: request });
  };

  const firstMessage = messages.find(message => message.kind === 'user');
  const title = firstMessage?.kind === 'user' ? firstMessage.text : 'New chat';

  return (
    <AiLayout
      networkName={currentNetwork.networkName}
      bodyRef={bodyRef}
      header={(
        <AiPageHeader title={title} onBack={(): void => navigate(RoutePath.Wallet, { replace: true })}>
          <AiIconButton icon='history' label='History' onClick={(): void => navigate(RoutePath.AiHistory)} />
          <AiIconButton icon='plus' label='New chat' onClick={onNew} />
        </AiPageHeader>
      )}
      footer={(
        <AiLoginGate>
          <AiComposer
            compact
            value={text}
            placeholder={messages.length > 0 ? 'Ask a follow-up' : 'Ask or tell Adena what to do'}
            answering={answering}
            canStop={canStop}
            onChange={setText}
            onSend={(message): void => {
              if (session.send(message)) setText('');
            }}
            onStop={(): void => {
              session.stop().catch(console.warn);
            }}
          />
        </AiLoginGate>
      )}
    >
      {showPrice && (
        <GnotPriceCard onClickSwap={(): void => setText('Swap GNOT on GnoSwap for ')} />
      )}
      <AiMessages
        messages={messages}
        renderProposal={(request): ReactElement => (
          <AiProposalCard
            request={request}
            activity={activities?.find(({ id }) => id === aiActivityId(identity, request.proposalId))}
            ready={activities !== undefined}
            onReview={onReview}
            onOpenScanner={(txhash): void => openScannerLink('/transactions/details', { txhash })}
          />
        )}
      />
      {status === 'loading' && <Progress role='status'>Loading chat...</Progress>}
      {answering && (
        <Progress role='status'>
          {status === 'reconnecting' ? 'Reconnecting...' : 'Working on it...'}
        </Progress>
      )}
      {incomplete && !error && <Progress>This answer is not complete.</Progress>}
      {error !== null && (
        <Spaced>
          <AiNotice
            tone='error'
            text={maybeSent
              ? 'Your message may have been sent. Reload the chat before you send it again.'
              : aiErrorText(error)}
            action={threadId
              ? {
                  text: 'Reload chat',
                  onClick: (): void => {
                    session.open(threadId, true).catch(console.warn);
                  },
                }
              : undefined}
          />
        </Spaced>
      )}
    </AiLayout>
  );
};

const GnotPriceCard = ({ onClickSwap }: { onClickSwap: () => void }): ReactElement | null => {
  const { navigate } = useAppNavigate();
  const { openScannerLink } = useLink();
  const { token, price, balance, worth } = useGnotQuote(useMainPortfolio());
  if (!token || !price) return null;
  return (
    <AiPriceCard
      price={price.usd}
      change24h={price.change24h}
      balance={balance}
      worth={worth}
      onClickSwap={onClickSwap}
      onClickSend={(): void =>
        navigate(RoutePath.TransferInput, { state: { tokenBalance: token } })}
      onClickScan={(): void => openScannerLink('')}
    />
  );
};

const Progress = styled.p`
  ${fonts.body3Reg};
  margin-top: 12px;
  color: ${getTheme('neutral', '_3')};
`;

const Spaced = styled.div`
  margin-top: 12px;
`;
