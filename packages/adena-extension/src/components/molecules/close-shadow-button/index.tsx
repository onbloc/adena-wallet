import { Button, Text } from '@components/atoms';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import type { JSX } from 'react';
import React from 'react';
import styled from 'styled-components';

interface Props {
  onClick: () => void;
}

export const CloseShadowButton = ({ onClick }: Props): JSX.Element => {
  return (
    <ButtonWrap>
      <Button fullWidth hierarchy='dark' onClick={onClick}>
        <Text type='body1Bold'>Close</Text>
      </Button>
    </ButtonWrap>
  );
};

const ButtonWrap = styled.div`
  ${mixins.flex({ direction: 'row' })};
  position: fixed;
  bottom: 0px;
  left: var(--adena-page-inset, 0px);
  right: var(--adena-page-inset, 0px);
  height: 96px;
  padding: 0px 20px;
  box-shadow: 0px -4px 4px rgba(0, 0, 0, 0.4);
  background-color: ${getTheme('neutral', '_8')};
  z-index: 1;
`;
