import type { RealmStatus } from '@adena-wallet/ai-sdk';
import { getTheme } from '@styles/theme';
import styled from 'styled-components';

export type RealmTone = 'verified' | 'look_alike' | 'exists' | 'not_found';

/** Green is only for a realm the service's catalog holds. */
export const toneOf = (status: RealmStatus | undefined): RealmTone => status ?? 'exists';

export const RealmTag = styled.span<{ $tone: RealmTone }>`
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  color: ${({ $tone, theme }): string => ({
    verified: theme.green._5,
    look_alike: theme.red._8,
    not_found: theme.red._4,
    exists: theme.neutral._3,
  })[$tone]};
  background-color: ${getTheme('neutral', '_7')};
`;
