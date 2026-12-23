import mixins from '@styles/mixins';
import { fonts, getTheme } from '@styles/theme';
import React, { KeyboardEvent, ReactElement, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';

const MAX_LENGTH = 4_000;

export interface AiComposerProps {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  /** An answer is running: the send button becomes a stop button. */
  answering?: boolean;
  canStop?: boolean;
  onStop?: () => void;
  autoFocus?: boolean;
  /** One line until it is expanded. */
  compact?: boolean;
}

export const AiComposer = ({
  value,
  placeholder,
  onChange,
  onSend,
  answering = false,
  canStop = false,
  onStop,
  autoFocus = false,
  compact = false,
}: AiComposerProps): ReactElement => {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inline = compact && !expanded;
  const canSend = !answering && value.trim() !== '';

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const send = (): void => {
    if (!canSend) return;
    setExpanded(false);
    onSend(value.trim());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // Enter also confirms a composed character, e.g. Hangul.
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <Box $inline={inline}>
      <Input
        ref={inputRef}
        value={value}
        rows={expanded ? 9 : inline ? 1 : 2}
        maxLength={MAX_LENGTH}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event): void => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <Actions>
        <ExpandButton
          type='button'
          aria-label={expanded ? 'Shrink input' : 'Expand input'}
          onClick={(): void => setExpanded(!expanded)}
        >
          <AiIcon name='expand' size={14} />
        </ExpandButton>
        {answering
          ? (
              <SendButton type='button' aria-label='Stop' disabled={!canStop} onClick={onStop}>
                <AiIcon name='stop' size={14} />
              </SendButton>
            )
          : (
              <SendButton type='button' aria-label='Send' disabled={!canSend} onClick={send}>
                <AiIcon name='arrowUp' size={14} />
              </SendButton>
            )}
      </Actions>
    </Box>
  );
};

const Box = styled.div<{ $inline: boolean }>`
  ${({ $inline }): ReturnType<typeof mixins.flex> =>
    $inline ? mixins.flex({ direction: 'row' }) : mixins.flex({ align: 'stretch' })};
  gap: 6px;
  width: 100%;
  padding: 12px;
  border: 1px solid ${getTheme('primary', '_6')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};
`;

const Input = styled.textarea`
  ${fonts.body2Reg};
  width: 100%;
  resize: none;
  color: ${getTheme('neutral', '_1')};

  &::placeholder {
    color: ${getTheme('neutral', '_4')};
  }
`;

const Actions = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  flex-shrink: 0;
`;

const ExpandButton = styled.button`
  ${mixins.flex()};
  width: 24px;
  height: 24px;
  color: ${getTheme('neutral', '_3')};
`;

const SendButton = styled.button`
  ${mixins.flex()};
  width: 28px;
  height: 28px;
  border-radius: 14px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('primary', '_6')};

  &:disabled {
    opacity: 0.4;
  }
`;
