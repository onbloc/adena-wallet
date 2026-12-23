import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiIcon, AiIconName } from './ai-icons';

export interface AiRowProps {
  icon: AiIconName;
  title: ReactNode;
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
    <AiIcon name='right' size={14} />
  </Row>
);

const Row = styled.button`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex: 1;
  width: 100%;
  min-width: 0;
  height: 46px;
  min-height: 46px;
  gap: 10px;
  padding: 0 10px 0 12px;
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
  color: ${getTheme('neutral', '_3')};
  background-color: ${getTheme('neutral', '_7')};
`;

const TextBox = styled.span`
  ${mixins.flex({ align: 'stretch' })};
  flex: 1;
  min-width: 0;
  gap: 1px;

  > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

const Title = styled.span`
  font-size: 13px;
  font-weight: 600;
  line-height: 17px;
  color: ${getTheme('neutral', '_2')};
`;

const Description = styled.span`
  font-size: 11.5px;
  line-height: 15px;
  color: ${getTheme('neutral', '_3')};
`;
