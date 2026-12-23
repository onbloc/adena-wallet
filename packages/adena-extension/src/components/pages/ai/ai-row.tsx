import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

import { AiIcon, AiIconName } from './ai-icons';

export interface AiRowProps {
  icon: AiIconName;
  title: string;
  description?: string;
  onClick: () => void;
}

export const AiRow = ({ icon, title, description, onClick }: AiRowProps): ReactElement => (
  <Row type='button' onClick={onClick}>
    <IconBox>
      <AiIcon name={icon} size={14} />
    </IconBox>
    <TextBox>
      <Title>{title}</Title>
      {description && <Description>{description}</Description>}
    </TextBox>
    <AiIcon name='right' size={12} />
  </Row>
);

const Row = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  gap: 10px;
  padding: 7px 12px;
  border-radius: 12px;
  text-align: left;
  color: ${getTheme('neutral', '_4')};
  background-color: ${getTheme('neutral', '_9')};

  &:hover {
    background-color: ${getTheme('neutral', '_7')};
  }

  svg {
    flex-shrink: 0;
  }
`;

const IconBox = styled.span`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  color: ${getTheme('primary', '_4')};
  background-color: ${getTheme('primary', '_9')};
`;

const TextBox = styled.span`
  ${mixins.flex({ align: 'stretch' })};
  flex: 1;
  min-width: 0;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

const Title = styled.span`
  ${fonts.body2Bold};
  color: ${getTheme('neutral', '_1')};
`;

const Description = styled.span`
  ${fonts.captionReg};
  color: ${getTheme('neutral', '_3')};
`;
