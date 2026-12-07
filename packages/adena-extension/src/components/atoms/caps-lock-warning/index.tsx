import { fonts, getTheme } from '@styles/theme';
import type { JSX } from 'react';
import styled from 'styled-components';

const Warning = styled.div`
  ${fonts.captionReg};
  width: 100%;
  padding-left: 16px;
  color: ${getTheme('webWarning', '_100')};
`;

export const CapsLockWarning = ({ active }: { active: boolean }): JSX.Element | null =>
  active ? <Warning role='status'>Caps Lock is on</Warning> : null;
