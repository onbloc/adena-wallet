import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { KeyboardEvent, ReactElement, useEffect, useLayoutEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiIcon } from './ai-icons';

const MAX_LENGTH = 4_000;
const MAX_INPUT_HEIGHT = 100;
const EXPANDED_INPUT_HEIGHT = 180;

export interface AiComposerProps {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  /** An answer is running: the send button becomes a stop button. */
  answering?: boolean;
  canStop?: boolean;
  onStop?: () => void;
  /** Arrow up puts this into an empty input. */
  lastRequest?: string;
  onRecall?: (text: string) => void;
  /** Changing it moves the focus into the input. */
  focusKey?: number;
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
  lastRequest,
  onRecall,
  focusKey = 0,
  compact = false,
}: AiComposerProps): ReactElement => {
  const [expanded, setExpanded] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inline = compact && !expanded;
  const canSend = !answering && value.trim() !== '';

  useEffect(() => {
    if (focusKey > 0) inputRef.current?.focus();
  }, [focusKey]);

  // Grows with the text; browsers do not all have `field-sizing` yet.
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = expanded
      ? `${EXPANDED_INPUT_HEIGHT}px`
      : `${Math.min(input.scrollHeight, MAX_INPUT_HEIGHT)}px`;
  }, [value, expanded]);

  const send = (): void => {
    if (!canSend) return;
    setExpanded(false);
    onSend(value.trim());
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    // The same keys confirm and pick a composed character, e.g. Hangul.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowUp' && value === '' && lastRequest) {
      event.preventDefault();
      onChange(lastRequest);
      onRecall?.(lastRequest);
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const input = (
    <Input
      ref={inputRef}
      value={value}
      rows={1}
      maxLength={MAX_LENGTH}
      placeholder={placeholder}
      aria-label='Message Adena AI'
      onChange={(event): void => onChange(event.target.value)}
      onKeyDown={onKeyDown}
    />
  );
  const expandButton = (
    <ExpandButton
      type='button'
      aria-label={expanded ? 'Shrink input' : 'Expand input'}
      onClick={(): void => setExpanded(!expanded)}
    >
      <AiIcon name='expand' />
    </ExpandButton>
  );
  const sendButton = answering
    ? (
        <SendButton type='button' className='stop' aria-label='Stop' disabled={!canStop} onClick={onStop}>
          <AiIcon name='stop' />
        </SendButton>
      )
    : (
        <SendButton type='button' aria-label='Send' disabled={!canSend} onClick={send}>
          <AiIcon name='arrowUp' size={15} />
        </SendButton>
      );

  // The input keeps its place in the tree, so expanding does not drop the focus.
  return (
    <Box $inline={inline}>
      {inline && expandButton}
      <InputRow key='input'>
        {!compact && <Sparkle><AiIcon name='sparkle' size={14} /></Sparkle>}
        {input}
      </InputRow>
      {inline
        ? sendButton
        : (
            <Actions>
              {expandButton}
              {sendButton}
            </Actions>
          )}
    </Box>
  );
};

/** Takes the input's place when nothing can be sent. */
export const AiComposerDisabled = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  height: 48px;
  padding: 0 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 16px;
  font-size: 14px;
  color: ${getTheme('neutral', '_3')};
  background-color: ${getTheme('neutral', '_9')};
`;

const Box = styled.div<{ $inline: boolean }>`
  ${({ $inline }): ReturnType<typeof mixins.flex> =>
    $inline
      ? mixins.flex({ direction: 'row' })
      : mixins.flex({ align: 'stretch', justify: 'space-between' })};
  gap: ${({ $inline }): string => ($inline ? '6px' : '0')};
  width: 100%;
  min-height: ${({ $inline }): string => ($inline ? '48px' : '72px')};
  padding: ${({ $inline }): string => ($inline ? '9px 10px 9px 6px' : '12px 10px 10px 14px')};
  border: 1px solid ${getTheme('neutral', 'b')};
  border-radius: ${({ $inline }): string => ($inline ? '16px' : '18px')};
  background-color: ${getTheme('neutral', '_9')};

  &:focus-within {
    border-color: ${getTheme('neutral', '_4')};
  }
`;

const InputRow = styled.div`
  ${mixins.flex({ direction: 'row', align: 'flex-start' })};
  flex: 1;
  min-width: 0;
  gap: 8px;
`;

const Sparkle = styled.span`
  ${mixins.flex()};
  height: 20px;
  color: ${getTheme('neutral', '_3')};
`;

const Input = styled.textarea`
  display: block;
  flex: 1;
  min-width: 0;
  padding: 0;
  resize: none;
  font-size: 14px;
  line-height: 20px;
  color: ${getTheme('neutral', '_1')};

  &::placeholder {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: ${getTheme('neutral', '_4')};
  }
`;

const Actions = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
  flex-shrink: 0;
  margin-left: -6px;
`;

const ExpandButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  color: ${getTheme('neutral', '_3')};
`;

const SendButton = styled.button`
  ${mixins.flex()};
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 14px;
  color: ${getTheme('neutral', '_1')};
  background-color: ${getTheme('primary', '_6')};

  &.stop {
    background-color: ${getTheme('neutral', 'b')};
  }

  &:disabled {
    opacity: 0.4;
  }
`;
