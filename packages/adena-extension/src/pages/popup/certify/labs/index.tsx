import { Text } from '@components/atoms';
import Toggle from '@components/atoms/toggle';
import { BottomFixedButton } from '@components/molecules';
import { useAi } from '@hooks/ai/use-ai';
import useAppNavigate from '@hooks/use-app-navigate';
import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import { RoutePath } from '@types';
import React, { ReactElement, useState } from 'react';
import { Navigate } from 'react-router';
import styled, { useTheme } from 'styled-components';

/** Experiments the user can turn on or off. AI mode asks for consent itself, per account. */
export const Labs = (): ReactElement => {
  const theme = useTheme();
  const { goBack } = useAppNavigate();
  const { available, loaded, labsEnabled, setLabsEnabled } = useAi();
  const [error, setError] = useState<string | null>(null);

  if (!available) return <Navigate replace to={RoutePath.Setting} />;

  const change = async (enabled: boolean): Promise<void> => {
    setError(null);
    try {
      await setLabsEnabled(enabled);
    }
    catch (cause) {
      console.warn(cause);
      setError('The setting could not be saved. Please try again.');
    }
  };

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
                change(enabled).catch(console.warn);
              }}
            />
          )}
        </Row>
        <Hint>
          Adds an AI button to the top bar. Nothing is sent before you agree there, once for each
          account.
        </Hint>
        {labsEnabled && (
          <Hint>
            Turning this off keeps your chats on the service. Delete them in History first if you want.
          </Hint>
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
