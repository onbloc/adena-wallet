import { aiErrorText } from '@common/ai/ai-error-text';
import { toChatTurns } from '@common/ai/chat-turns';
import { AiDepositChain, SWAP_GNOT_MESSAGE } from '@common/ai/suggestions';
import { AiAccount } from '@common/provider/ai/ai-context';
import { AiAccountRoute } from '@components/pages/ai/ai-account-route';
import { AiComposer } from '@components/pages/ai/ai-composer';
import { AiDepositCard } from '@components/pages/ai/ai-deposit-card';
import { AiIconButton, AiPageHeader } from '@components/pages/ai/ai-layout';
import { AiLoginGate } from '@components/pages/ai/ai-login-gate';
import { AiTurn, AiUserBubble } from '@components/pages/ai/ai-messages';
import { AiNotice } from '@components/pages/ai/ai-notice';
import { AiPriceCard } from '@components/pages/ai/ai-price-card';
import { AiOutOfRunsInput, isOutOfRuns } from '@components/pages/ai/ai-run-limits';
import { AiThread } from '@components/pages/ai/ai-thread';
import { AiWorkingCard, AiWorkingLine } from '@components/pages/ai/ai-working';
import { useAi } from '@hooks/ai/use-ai';
import { useAiRunLimits } from '@hooks/ai/use-ai-run-limits';
import { useChatSession } from '@hooks/ai/use-chat-session';
import { useGnotQuote } from '@hooks/ai/use-gnot-quote';
import { useAccountChainAddresses } from '@hooks/use-account-chain-addresses';
import { useAccountName } from '@hooks/use-account-name';
import useAppNavigate from '@hooks/use-app-navigate';
import { useCurrentAccount } from '@hooks/use-current-account';
import useLink from '@hooks/use-link';
import { useNetwork } from '@hooks/use-network';
import { useMainPortfolio } from '@hooks/wallet/use-main-portfolio';
import { getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useEffect, useState } from 'react';
import { generatePath, useNavigate, useParams } from 'react-router';
import styled from 'styled-components';

export const AiChat = (): ReactElement => (
  <AiAccountRoute>{account => <AiChatView account={account} />}</AiAccountRoute>
);

const AiChatView = ({ account }: { account: AiAccount }): ReactElement => {
  const { session } = account;
  const { threadId: routeThreadId } = useParams<{ threadId: string }>();
  const { navigate, params } = useAppNavigate<RoutePath.AiChat>();
  const navigatePath = useNavigate();
  const { currentNetwork } = useNetwork();
  const { login } = useAi();
  const limits = useAiRunLimits(account);
  const { threadId, messages, status, canStop, error, incomplete, unsentText, maybeSent } = useChatSession(session);
  const [text, setText] = useState('');
  const answering = status === 'answering' || status === 'reconnecting';
  const showPrice = params?.showPrice === true;
  const deposit = params?.deposit;

  const onSend = (message: string): boolean => {
    const sent = session.send(message);
    if (sent) setText('');
    return sent;
  };

  const askSwap = (): void => {
    if (!onSend(SWAP_GNOT_MESSAGE)) setText(SWAP_GNOT_MESSAGE);
  };
  const turns = toChatTurns(messages).map((turn, index) => (showPrice && index === 0
    ? (
        <React.Fragment key={index}>
          <AiTurn messages={turn.slice(0, 1)} />
          <GnotPriceCard onClickSwap={askSwap} />
          <AiTurn messages={turn.slice(1)} />
        </React.Fragment>
      )
    : <AiTurn key={index} messages={turn} />));
  if (deposit) turns.unshift(<DepositAnswer key='deposit' chain={deposit.chain} symbols={deposit.symbols} />);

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

  const onStop = (): void => {
    session.stop().catch(console.warn);
  };

  useEffect(() => {
    if (!answering || !canStop) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      // The browser would close the popup.
      event.preventDefault();
      onStop();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [answering, canStop, session]);

  const onNew = (): void => {
    session.startNew();
    setText('');
    navigatePath(generatePath(RoutePath.AiChat, {}), { replace: true, state: null });
  };

  const requests = messages.flatMap(message => (message.kind === 'user' ? [message.text] : []));
  const title = deposit ? `Deposit ${deposit.symbols.join(' and ')}` : requests[0] ?? 'New chat';
  const lastMessage = messages[messages.length - 1];
  const reconnecting = status === 'reconnecting';

  const placeholder = answering
    ? 'Adena is working...'
    : turns.length > 0 ? 'Ask a follow-up' : 'Ask or tell Adena what to do';

  return (
    <AiThread
      networkName={currentNetwork.networkName}
      turns={turns}
      header={(
        <AiPageHeader title={title} onBack={(): void => navigate(RoutePath.Wallet, { replace: true })}>
          <AiIconButton icon='history' label='History' onClick={(): void => navigate(RoutePath.AiHistory)} />
          <AiIconButton icon='plus' label='New chat' onClick={onNew} />
        </AiPageHeader>
      )}
      footer={(
        <AiLoginGate>
          {isOutOfRuns(limits) && !answering
            ? <AiOutOfRunsInput limits={limits} />
            : (
                <AiComposer
                  compact
                  value={text}
                  placeholder={placeholder}
                  answering={answering}
                  canStop={canStop}
                  lastRequest={requests[requests.length - 1]}
                  onChange={setText}
                  onSend={onSend}
                  onStop={onStop}
                />
              )}
        </AiLoginGate>
      )}
    >
      {status === 'loading' && <Hint role='status'>Loading chat...</Hint>}
      {answering && (lastMessage?.kind === 'user'
        ? <AiWorkingCard reconnecting={reconnecting} />
        : <AiWorkingLine reconnecting={reconnecting} />)}
      {incomplete && !error && <Hint>This answer is not complete.</Hint>}
      {error !== null && (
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
      )}
    </AiThread>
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

/** Answered by the wallet: nothing of it goes to the AI service. */
const DepositAnswer = ({ chain, symbols }: { chain: AiDepositChain; symbols: string[] }): ReactElement => {
  const { currentAccount } = useCurrentAccount();
  const { accountNames } = useAccountName();
  const { currentNetwork } = useNetwork();
  const entry = useAccountChainAddresses().find(({ chain: { chainGroup } }) => chainGroup === chain);
  return (
    <>
      <AiUserBubble>{`I want to deposit ${symbols.join(' and ')}`}</AiUserBubble>
      <AiDepositCard
        accountName={currentAccount ? accountNames[currentAccount.id] ?? currentAccount.name : ''}
        address={entry?.address ?? null}
        chainName={chain === 'gno' ? `Gno.land ${currentNetwork.networkName}` : 'AtomOne'}
        symbols={symbols}
      />
    </>
  );
};

const Hint = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;
