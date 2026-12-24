import { holdsPrivateKey, holdsSeedPhrase } from '@common/ai/secret-text';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { ReactElement } from 'react';
import styled from 'styled-components';

export const SEED_PHRASE_ERROR = 'This is a seed phrase. Never share it, not even with the AI.';
const PRIVATE_KEY_ERROR = 'This looks like a private key. Never share one. If it is a transaction hash, ask about it in the chat.';

/** Why typed words must not be sent, or null. */
export const secretError = (text: string): string | null => {
  if (holdsSeedPhrase(text)) return SEED_PHRASE_ERROR;
  return holdsPrivateKey(text) ? PRIVATE_KEY_ERROR : null;
};

/** Always open below a list of choices, so it is seen without choosing anything first. */
export const OwnAnswer = ({ label, value, invalid, onChange }: {
  /** What the choices are about. */
  label: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}): ReactElement => (
  <Own>
    <span>Or type your own answer</span>
    <InputBox $invalid={invalid}>
      <input
        type='text'
        value={value}
        aria-label={`Your own answer: ${label}`}
        aria-invalid={invalid}
        placeholder='Type your answer'
        autoComplete='off'
        spellCheck={false}
        onChange={(event): void => onChange(event.target.value)}
      />
    </InputBox>
  </Own>
);

const Own = styled.label`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
  margin-top: 4px;
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;

export const InputBox = styled.span<{ $invalid: boolean }>`
  ${mixins.flex({ direction: 'row' })};
  min-height: 40px;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid ${({ $invalid, theme }): string => ($invalid ? theme.red._5 : theme.neutral._7)};
  border-radius: 12px;
  background-color: ${getTheme('neutral', '_9')};

  &:focus-within {
    border-color: ${({ $invalid, theme }): string => ($invalid ? theme.red._5 : theme.neutral._4)};
  }

  input {
    flex: 1;
    min-width: 0;
    font-size: 14px;
    line-height: 20px;
    color: ${getTheme('neutral', '_1')};

    &::placeholder {
      color: ${getTheme('neutral', '_4')};
    }
  }

  b {
    max-width: 50%;
    font-size: 13px;
    font-weight: 600;
    overflow-wrap: anywhere;
    color: ${getTheme('neutral', '_2')};
  }
`;

export const Problem = styled.span`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('red', '_5')};
`;
