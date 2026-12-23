import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiIcon, AiIconName } from './ai-icons';

/** Fills the area below the header with the AI mode bar on top. */
export const AiLayout = ({
  networkName,
  header,
  footer,
  children,
  bodyRef,
}: {
  networkName: string;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  bodyRef?: React.Ref<HTMLDivElement>;
}): ReactElement => (
  <Wrapper>
    <ModeBar>
      <AiIcon name='sparkle' size={10} />
      AI mode
      <Beta>beta</Beta>
      ·
      <b>{networkName}</b>
    </ModeBar>
    {header}
    <Body ref={bodyRef}>{children}</Body>
    {footer && <Footer>{footer}</Footer>}
  </Wrapper>
);

export const AiPageHeader = ({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children?: ReactNode;
}): ReactElement => (
  <HeaderRow>
    <AiIconButton icon='back' label='Back' onClick={onBack} />
    <HeaderTitle>{title}</HeaderTitle>
    {children}
  </HeaderRow>
);

export const AiIconButton = ({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: AiIconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}): ReactElement => (
  <IconButton type='button' aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    <AiIcon name={icon} />
  </IconButton>
);

const Wrapper = styled.main`
  && {
    position: fixed;
    top: 50px;
    right: 0;
    bottom: 0;
    left: 0;
    width: auto;
    height: auto;
    min-width: 0;
    min-height: 0;
    padding: 0;
  }
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
`;

const ModeBar = styled.div`
  ${mixins.flex({ direction: 'row' })};
  ${fonts.body3Reg};
  flex-shrink: 0;
  gap: 5px;
  height: 30px;
  color: ${getTheme('primary', '_2')};
  background-color: ${getTheme('primary', '_1')};

  b {
    font-weight: 700;
  }
`;

const Beta = styled.span`
  padding: 0 4px;
  border-radius: 4px;
  font-size: 10px;
  line-height: 14px;
  background-color: ${getTheme('primary', '_9')};
`;

const HeaderRow = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex-shrink: 0;
  gap: 8px;
  height: 44px;
  padding: 0 16px;
  border-bottom: 1px solid ${getTheme('neutral', '_7')};
`;

const HeaderTitle = styled.span`
  ${fonts.body1Bold};
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const IconButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: ${getTheme('neutral', '_3')};

  &:hover:not(:disabled) {
    color: ${getTheme('neutral', '_1')};
    background-color: ${getTheme('neutral', '_7')};
  }

  &:disabled {
    opacity: 0.4;
  }
`;

const Body = styled.div`
  flex: 1;
  min-height: 0;
  padding: 12px 20px 16px;
  overflow-x: hidden;
  overflow-y: auto;
`;

const Footer = styled.div`
  flex-shrink: 0;
  padding: 8px 20px 16px;
`;
