import { fonts, getTheme } from '@styles/theme';
import type { JSX } from 'react';
import styled from 'styled-components';

const Warning = styled.div`
  ${fonts.captionReg};
  width: 100%;
  padding-left: 16px;
  min-height: 1lh;
  color: ${getTheme('webWarning', '_100')};
`;

export const CapsLockWarning = ({ active }: { active: boolean }): JSX.Element => (
  <Warning role='status'>{active && 'Caps Lock is on'}</Warning>
);
