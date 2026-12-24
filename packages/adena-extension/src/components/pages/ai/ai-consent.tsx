import { hasDataConsent, requestDataConsent } from '@common/ai/firefox-data-consent';
import { useAi } from '@hooks/ai/use-ai';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement, useEffect, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon, AiIconName } from './ai-icons';
import { AiBeta, AiLayout } from './ai-layout';
import { AiRunningSchedules } from './ai-running-schedules';

const POINTS: { icon: AiIconName; title: string; text: string }[] = [
  {
    icon: 'globe',
    title: 'Answers from all of Gno.land',
    text: 'Adena AI reads on-chain and off-chain Gno.land data and gives you the answer that fits your wallet.',
  },
  {
    icon: 'shield',
    title: 'You own the approval',
    text: 'Adena AI never touches your keys. You approve every transaction in your wallet, or once for a schedule within the limits it shows.',
  },
  {
    icon: 'eye',
    title: 'What is shared',
    text: 'Your messages, address, network, language, time zone and the results and hashes of '
      + 'transactions it prepared go to the Onbloc AI service. '
      + 'When you send to a saved name, that name and its address go too, never your whole Address Book. '
      + 'What you ask and the wallet data it looks up also reach OpenAI. '
      + 'Chats are kept for 30 days and may be reviewed to improve the service and prevent abuse.',
  },
];

/** Asked once per account, before anything of it is sent to the AI service. */
export const AiConsent = ({ networkName }: { networkName: string }): ReactElement => {
  const { giveConsent, setMode } = useAi();
  const [error, setError] = useState<string | null>(null);
  // Known before the click: Firefox only shows its prompt inside the gesture.
  const [needsBrowserConsent, setNeedsBrowserConsent] = useState<boolean | null>(null);

  useEffect(() => {
    hasDataConsent()
      .then(granted => setNeedsBrowserConsent(granted === false))
      .catch(() => setNeedsBrowserConsent(true));
  }, []);

  const onAgree = async (): Promise<void> => {
    setError(null);
    try {
      if (needsBrowserConsent && !(await requestDataConsent())) {
        setError('Firefox needs your permission to send this data. AI mode stays off.');
        return;
      }
      await giveConsent();
    }
    catch (cause) {
      console.warn(cause);
      setError('The setting could not be saved. Please try again.');
    }
  };

  return (
    <AiLayout walletMode networkName={networkName}>
      <AiRunningSchedules />
      <Card>
        <Title>
          <AiIcon name='sparkle' size={18} />
          <h1>Try AI mode</h1>
          <AiBeta>beta</AiBeta>
        </Title>
        <ul>
          {POINTS.map(({ icon, title, text }) => (
            <Point key={title}>
              <AiIcon name={icon} size={18} />
              <div>
                <b>{title}</b>
                <p>{text}</p>
              </div>
            </Point>
          ))}
        </ul>
        <Hint>
          Never enter your seed phrase, private key or password. Adena signs in with this account; that
          sends no transaction.
        </Hint>
        <Hint>30 free requests a day per account. Switch back at any time.</Hint>
        {error && <Hint role='alert' className='error'>{error}</Hint>}
        <AiButtonRow>
          <AiButton
            onClick={(): void => {
              setMode(false).catch(console.warn);
            }}
          >
            Not now
          </AiButton>
          <AiButton
            $primary
            $fill
            disabled={needsBrowserConsent === null}
            onClick={(): void => {
              onAgree().catch(console.warn);
            }}
          >
            Turn on AI mode
            <AiIcon name='right' size={14} />
          </AiButton>
        </AiButtonRow>
      </Card>
    </AiLayout>
  );
};

const Card = styled.section`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  gap: 14px;
  padding: 18px;
  border-radius: 18px;
  background-color: ${getTheme('neutral', '_9')};

  ul {
    ${mixins.flex({ align: 'stretch' })};
    gap: 12px;
  }
`;

const Title = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 8px;
  color: ${getTheme('neutral', '_3')};

  h1 {
    font-size: 18px;
    font-weight: 700;
    line-height: 24px;
    color: ${getTheme('neutral', '_1')};
  }
`;

const Point = styled.li`
  ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'flex-start' })};
  gap: 10px;
  color: ${getTheme('neutral', '_3')};

  svg {
    flex-shrink: 0;
  }

  b {
    font-size: 13px;
    font-weight: 600;
    line-height: 19px;
    color: ${getTheme('neutral', '_2')};
  }

  p {
    font-size: 12.5px;
    line-height: 18px;
  }
`;

const Hint = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};

  &.error {
    color: ${getTheme('red', '_4')};
  }
`;
