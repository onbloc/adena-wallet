import {
  type InputField,
  type InputOption,
  type InputRequestCard,
  inputRequestMessage,
  readAmountAnswer,
} from '@adena-wallet/ai-sdk';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { addressValidationCheck } from '@common/utils/client-utils';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import { EnglishMnemonic } from 'adena-module';
import React, { FormEvent, ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiButton } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiCardProps } from './card-context';
import { CardNote, CardOption, CardOptionText, CardPath, CardSection } from './card-parts';

const GNOT_DECIMALS = 6;

const isSeedPhrase = (answer: string): boolean => {
  try {
    return Boolean(new EnglishMnemonic((answer.toLowerCase().match(/[a-z]+/g) ?? []).join(' ')));
  }
  catch {
    return false;
  }
};

/** Why an answer cannot be sent, or null. An empty one is only missing. */
const answerError = ({ type, unit }: InputField, answer: string): string | null => {
  const text = answer.trim();
  if (!text) return null;
  if (isSeedPhrase(text)) return 'This is a seed phrase. Never share it, not even with the AI.';
  if (type === 'address') {
    return text.startsWith('g1') && addressValidationCheck(text) ? null : 'This is not a valid Gno.land address.';
  }
  if (type !== 'amount') return null;
  if (!readAmountAnswer(text)) return 'Enter a number above 0, such as 1.5.';
  return unit === GNOT_TOKEN.symbol && (text.split('.')[1] ?? '').length > GNOT_DECIMALS
    ? `GNOT has up to ${GNOT_DECIMALS} decimals.`
    : null;
};

/** Answering only sends a message; a transaction it leads to is still reviewed and signed. */
export const AiInputRequestCard = (
  { card, latest, canAsk, onAsk }: AiCardProps<InputRequestCard>,
): ReactElement => {
  const { question, request, fields } = card;
  const [answers, setAnswers] = useState<string[]>(() => fields.map(() => ''));
  if (!latest) return <Question>{question}</Question>;

  const setAnswer = (index: number, answer: string): void =>
    setAnswers(current => current.map((value, at) => (at === index ? answer : value)));
  const valid = fields.every((field, index) => answerError(field, answers[index]) === null);
  const message = valid ? inputRequestMessage(card, answers) : null;
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (canAsk && message) onAsk(message);
  };
  // One choice is an answer by itself.
  const onlyChoice = fields.length === 1 && fields[0].type === 'choice';
  const onChoose = (index: number, value: string): void => {
    const chosen = onlyChoice ? inputRequestMessage(card, [value]) : null;
    if (chosen) onAsk(chosen);
    else setAnswer(index, value);
  };

  return (
    <Form aria-label={question} onSubmit={onSubmit}>
      <Question>{question}</Question>
      {request !== null && <CardNote>{request}</CardNote>}
      {fields.map((field, index) => {
        const props = { field, answer: answers[index], onChange: (answer: string): void => setAnswer(index, answer) };
        return field.type === 'choice'
          ? (
              <Choice
                key={field.label}
                {...props}
                sends={onlyChoice}
                disabled={!canAsk}
                onChoose={(value): void => onChoose(index, value)}
              />
            )
          : <Input key={field.label} {...props} />;
      })}
      <CardNote>Answers go to the AI service. Never enter a seed phrase, private key or password.</CardNote>
      {(!onlyChoice || message) && (
        <SubmitButton $primary disabled={!canAsk || !message}>Continue</SubmitButton>
      )}
    </Form>
  );
};

interface FieldProps {
  field: InputField;
  answer: string;
  onChange: (answer: string) => void;
}

const Input = ({ field, answer, onChange }: FieldProps): ReactElement => {
  const [left, setLeft] = useState(false);
  const { type, label, unit } = field;
  const error = left ? answerError(field, answer) : null;
  return (
    <Field>
      <span>{label}</span>
      <InputBox $invalid={error !== null}>
        <input
          type='text'
          value={answer}
          inputMode={type === 'amount' ? 'decimal' : undefined}
          placeholder={type === 'amount' ? '0' : type === 'address' ? 'g1...' : undefined}
          autoComplete='off'
          spellCheck={false}
          aria-invalid={error !== null}
          onChange={(event): void => onChange(event.target.value)}
          onFocus={(): void => setLeft(false)}
          onBlur={(): void => setLeft(true)}
        />
        {type === 'amount' && unit && <b>{unit}</b>}
      </InputBox>
      {error && <Problem role='alert'>{error}</Problem>}
    </Field>
  );
};

const Choice = ({ field, answer, onChange, sends, disabled, onChoose }: FieldProps & {
  /** Choosing an option sends it at once. */
  sends: boolean;
  disabled: boolean;
  onChoose: (value: string) => void;
}): ReactElement => {
  const { label, options } = field;
  const [other, setOther] = useState(false);
  const error = other ? answerError(field, answer) : null;
  return (
    <Options role='group' aria-label={label}>
      {!sends && <span>{label}</span>}
      {options.map((option, index) => (
        <Option
          key={index}
          aria-pressed={sends ? undefined : !other && answer === option.value}
          disabled={disabled}
          onClick={(): void => {
            setOther(false);
            onChoose(option.value);
          }}
        >
          <OptionText option={option} />
          {sends && <AiIcon name='right' size={14} />}
        </Option>
      ))}
      {other
        ? (
            <InputBox $invalid={error !== null}>
              <input
                type='text'
                autoFocus
                value={answer}
                aria-label={`Other: ${label}`}
                placeholder='Type your answer'
                onChange={(event): void => onChange(event.target.value)}
              />
            </InputBox>
          )
        : (
            <Option
              disabled={disabled}
              onClick={(): void => {
                setOther(true);
                onChange('');
              }}
            >
              <CardOptionText>Something else</CardOptionText>
            </Option>
          )}
      {error && <Problem role='alert'>{error}</Problem>}
    </Options>
  );
};

/** What is sent is always readable: the AI wrote both the label and the value. */
const OptionText = ({ option: { label, value, description } }: { option: InputOption }): ReactElement => (
  <CardOptionText>
    {label}
    {description && <small>{description}</small>}
    {value !== label && (/\s/.test(value) ? <small>{value}</small> : <CardPath>{value}</CardPath>)}
  </CardOptionText>
);

const Question = styled.p`
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  overflow-wrap: anywhere;
`;

const Form = styled(CardSection).attrs({ as: 'form' })`
  gap: 10px;
`;

const SubmitButton = styled(AiButton).attrs({ type: 'submit' })``;

const Field = styled.label`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;

const Options = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;

const Option = styled(CardOption)`
  border: 1px solid transparent;

  &[aria-pressed='true'] {
    border-color: ${getTheme('primary', '_6')};
  }

  &:disabled {
    opacity: 0.5;
  }
`;

const InputBox = styled.span<{ $invalid: boolean }>`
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

const Problem = styled.span`
  color: ${getTheme('red', '_5')};
`;
