import { hasDataConsent, requestDataConsent } from '@common/ai/firefox-data-consent';
import { Text } from '@components/atoms';
import Toggle from '@components/atoms/toggle';
import { BottomFixedButton, BottomFixedButtonGroup } from '@components/molecules';
import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useEffect, useState } from 'react';
import { Navigate } from 'react-router';
import styled, { useTheme } from 'styled-components';

/** Experiments the user can turn on. The AI beta asks for consent every time it is turned on. */
export const Labs = (): ReactElement => {
  const theme = useTheme();
  const { goBack } = useAppNavigate();
  const { available, loaded, labsEnabled, setLabsEnabled } = useAi();
  const [consenting, setConsenting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Known before the click: Firefox only shows its prompt inside the gesture.
  const [needsBrowserConsent, setNeedsBrowserConsent] = useState(false);

  useEffect(() => {
    hasDataConsent()
      .then(granted => setNeedsBrowserConsent(granted === false))
      .catch(console.warn);
  }, []);

  if (!available) return <Navigate replace to={RoutePath.Setting} />;

  const change = async (enabled: boolean): Promise<void> => {
    setError(null);
    try {
      if (enabled && needsBrowserConsent && !(await requestDataConsent())) {
        setError('Firefox needs your permission to send this data. AI beta stays off.');
        return;
      }
      await setLabsEnabled(enabled);
      setConsenting(false);
    }
    catch (cause) {
      console.warn(cause);
      setError('The setting could not be saved. Please try again.');
    }
  };

  if (consenting) {
    return (
      <Wrapper>
        <Text type='header4'>Turn on AI beta?</Text>
        <Hint>To answer you, Adena sends this data to the Onbloc AI service:</Hint>
        <Card as='ul'>
          <li>Your messages and the AI’s answers</li>
          <li>Your account address and the network you use</li>
          <li>Your language and time zone</li>
        </Card>
        <Hint>
          The service uses OpenAI models, so your chats and the wallet data it looks up for you, such
          as balances, also reach OpenAI. Don’t enter your seed phrase, private key or password.
        </Hint>
        <Hint>
          Adena signs in to the service with your account when you start using it. This sends no
          transaction and never shares your keys. Answers can be wrong.
        </Hint>
        {error && <Hint role='alert' $color={theme.red._4}>{error}</Hint>}
        <BottomFixedButtonGroup
          leftButton={{
            text: 'Cancel',
            onClick: (): void => {
              setError(null);
              setConsenting(false);
            },
          }}
          rightButton={{
            primary: true,
            text: 'Agree',
            onClick: (): void => {
              change(true).catch(console.warn);
            },
          }}
        />
      </Wrapper>
    );
  }

  return (
    <Wrapper>
      <Text type='header4'>Labs</Text>
      <Hint>Try features that are still being worked on. They can change or go away.</Hint>
      <Card>
        <Row>
          <Text type='body1Bold'>AI beta</Text>
          {loaded && (
            <Toggle
              activated={labsEnabled}
              onToggle={(enabled): void => {
                if (enabled) {
                  setConsenting(true);
                  return;
                }
                change(false).catch(console.warn);
              }}
            />
          )}
        </Row>
        <Hint>
          Ask about your wallet and Gno.land in a chat. Switch between AI mode and the wallet from the
          top bar.
        </Hint>
        {labsEnabled && (
          <Hint>Turning this off keeps your chats on the service. Delete them in History first if you want.</Hint>
        )}
      </Card>
      {error && <Hint role='alert' $color={theme.red._4}>{error}</Hint>}
      <BottomFixedButton onClick={goBack} />
    </Wrapper>
  );
};

const Wrapper = styled.main`
  ${mixins.flex({ align: 'flex-start', justify: 'flex-start' })};
  width: 100%;
  height: 100%;
  gap: 12px;
  padding-top: 24px;
  padding-bottom: 103px;
  overflow-y: auto;
`;

const Card = styled.section`
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  ${fonts.body2Reg};
  width: 100%;
  gap: 8px;
  padding: 16px;
  border-radius: 18px;
  background-color: ${getTheme('neutral', '_9')};
  border: 1px solid ${getTheme('neutral', '_7')};
`;

const Row = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  width: 100%;
`;

const Hint = styled.p<{ $color?: string }>`
  ${fonts.body3Reg};
  line-height: 18px;
  color: ${({ $color, theme }): string => $color ?? theme.neutral._3};
`;
