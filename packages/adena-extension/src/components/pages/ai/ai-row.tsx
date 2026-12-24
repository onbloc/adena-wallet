import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled, { css } from 'styled-components';

import { AiIcon, AiIconName } from './ai-icons';

export interface AiRowProps {
  icon: AiIconName;
  title: string;
  /** A short mark after the title. */
  tag?: string;
  description?: string;
  /** Shows the description green, for something that was carried out. */
  success?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export const AiRow = ({ icon, title, tag, description, success, disabled, onClick }: AiRowProps): ReactElement => (
  <Row type='button' disabled={disabled} onClick={onClick}>
    <IconBox>
      <AiIcon name={icon} size={14} />
    </IconBox>
    <TextBox>
      <TitleLine>
        <Title>{title}</Title>
        {tag && <Tag>{tag}</Tag>}
      </TitleLine>
      {description && <Description $success={success}>{description}</Description>}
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

  &:hover:not(:disabled) {
    background-color: ${getTheme('neutral', '_7')};
  }

  &:disabled {
    opacity: 0.5;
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
`;

const ellipsis = css`
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const TitleLine = styled.span`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 6px;
  min-width: 0;
`;

const Tag = styled.span`
  flex-shrink: 0;
  padding: 0 4px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  line-height: 14px;
  color: ${getTheme('neutral', '_3')};
  background-color: ${getTheme('neutral', '_7')};
`;

const Title = styled.span`
  ${ellipsis};
  font-size: 13px;
  font-weight: 600;
  line-height: 17px;
  color: ${getTheme('neutral', '_2')};
`;

const Description = styled.span<{ $success?: boolean }>`
  ${ellipsis};
  font-size: 11.5px;
  line-height: 15px;
  color: ${({ $success, theme }): string => ($success ? theme.green._5 : theme.neutral._3)};
`;
