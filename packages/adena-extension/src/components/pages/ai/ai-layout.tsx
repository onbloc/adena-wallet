import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { ReactElement, ReactNode } from 'react';
import styled from 'styled-components';

import { AiIcon, AiIconName } from './ai-icons';

/** Fills the area below the header with the network bar on top. */
export const AiLayout = ({
  networkName,
  walletMode = false,
  header,
  footer,
  overlay,
  children,
  bodyRef,
  onScroll,
}: {
  networkName: string;
  /** AI mode is not on yet, so the bar is the wallet's. */
  walletMode?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  /** Floats above the end of the scrolled area. */
  overlay?: ReactNode;
  children: ReactNode;
  bodyRef?: React.Ref<HTMLDivElement>;
  onScroll?: () => void;
}): ReactElement => (
  <Wrapper>
    <ModeBar>
      {walletMode
        ? 'You are on'
        : (
            <>
              <AiIcon name='sparkle' size={12} />
              AI mode
              <AiBeta $tinted>beta</AiBeta>
              ·
            </>
          )}
      <b>{networkName}</b>
    </ModeBar>
    {header}
    <BodyArea>
      <Body ref={bodyRef} onScroll={onScroll}>{children}</Body>
      {overlay && <Overlay>{overlay}</Overlay>}
    </BodyArea>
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
    <AiIcon name={icon} size={17} />
  </IconButton>
);

export const AiBeta = styled.span<{ $tinted?: boolean }>`
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  line-height: 14px;
  color: ${({ $tinted, theme }): string => ($tinted ? theme.primary._2 : theme.neutral._3)};
  background-color: ${({ $tinted, theme }): string => ($tinted ? `${theme.primary._2}33` : theme.neutral._7)};
`;

/** Small capitals above a value or a group. */
export const AiLabel = styled.span`
  font-size: 11px;
  font-weight: 500;
  line-height: 14px;
  letter-spacing: 0.3px;
  text-transform: uppercase;
  color: ${getTheme('neutral', '_3')};
`;

const Wrapper = styled.main`
  && {
    position: fixed;
    top: 50px;
    right: var(--adena-page-inset, 0px);
    bottom: 0;
    left: var(--adena-page-inset, 0px);
    width: auto;
    height: auto;
    min-width: 0;
    min-height: 0;
    padding: 0;
  }
  ${mixins.flex({ align: 'stretch', justify: 'flex-start' })};
  font-variant-numeric: tabular-nums;
`;

const ModeBar = styled.div`
  ${mixins.flex({ direction: 'row' })};
  flex-shrink: 0;
  gap: 5px;
  height: 30px;
  font-size: 13px;
  color: ${getTheme('primary', '_2')};
  background-color: ${getTheme('primary', '_1')};

  b {
    font-weight: 700;
  }
`;

const HeaderRow = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  flex-shrink: 0;
  gap: 4px;
  height: 44px;
  padding: 0 14px 0 12px;
  border-bottom: 1px solid ${getTheme('neutral', '_7')};
`;

const HeaderTitle = styled.h1`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 15px;
  font-weight: 600;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const IconButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  color: ${getTheme('neutral', '_3')};

  &:hover:not(:disabled) {
    color: ${getTheme('neutral', '_1')};
    background-color: ${getTheme('neutral', '_7')};
  }

  &:disabled {
    opacity: 0.4;
  }
`;

const BodyArea = styled.div`
  position: relative;
  flex: 1;
  min-height: 0;
`;

const Body = styled.div`
  position: absolute;
  inset: 0;
  padding: 12px 20px;
  overflow-x: hidden;
  overflow-y: auto;
`;

const Overlay = styled.div`
  position: absolute;
  right: 20px;
  bottom: 8px;
`;

const Footer = styled.div`
  ${fonts.body3Reg};
  flex-shrink: 0;
  padding: 0 20px 12px;
`;
