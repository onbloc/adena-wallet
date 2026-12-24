import {
  type InputField,
  type InputOption,
  type InputRequestCard,
  inputRequestMessage,
  readAmountAnswer,
} from '@adena-wallet/ai-sdk';
import { holdsPrivateKey, holdsSeedPhrase } from '@common/ai/secret-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { addressValidationCheck } from '@common/utils/client-utils';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { FormEvent, ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiButton } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiCardProps } from './card-context';
import { CardNote, CardOption, CardOptionText, CardPath, CardSection } from './card-parts';

const GNOT_DECIMALS = 6;

const SEED_PHRASE_ERROR = 'This is a seed phrase. Never share it, not even with the AI.';

/** Why an answer cannot be sent, or null. An empty one is only missing. */
const answerError = ({ type, unit, options }: InputField, answer: string): string | null => {
  const text = answer.trim();
  if (!text) return null;
  if (holdsSeedPhrase(text)) return SEED_PHRASE_ERROR;
  if (type === 'address') {
    return text.startsWith('g1') && addressValidationCheck(text) ? null : 'This is not a valid Gno.land address.';
  }
  if (type !== 'amount') {
    // The AI wrote the options, so a hash among them is no secret of the user.
    return holdsPrivateKey(text) && !options.some(({ value }) => value === answer)
      ? 'This looks like a private key. Never share one. If it is a transaction hash, ask about it in the chat.'
      : null;
  }
  if (!readAmountAnswer(text)) return 'Enter a number above 0, such as 1.5.';
  return unit === GNOT_TOKEN.symbol && (text.split('.')[1] ?? '').length > GNOT_DECIMALS
    ? `GNOT has up to ${GNOT_DECIMALS} decimals.`
    : null;
};

/** A seed phrase can be spread over the fields that take words. */
const isSplitSeedPhrase = (fields: InputField[], answers: string[]): boolean =>
  holdsSeedPhrase(answers.filter((_, index) => ['text', 'choice'].includes(fields[index].type)).join(' '));

/** Answering only sends a message; a transaction it leads to is still reviewed and signed. */
export const AiInputRequestCard = (
  { card, latest, canAsk, onAsk }: AiCardProps<InputRequestCard>,
): ReactElement => {
  const { question, request, fields } = card;
  const [answers, setAnswers] = useState<string[]>(() => fields.map(() => ''));
  if (!latest) return <Question>{question}</Question>;

  const setAnswer = (index: number, answer: string): void =>
    setAnswers(current => current.map((value, at) => (at === index ? answer : value)));
  const toMessage = (values: string[]): string | null =>
    fields.every((field, index) => answerError(field, values[index]) === null) && !isSplitSeedPhrase(fields, values)
      ? inputRequestMessage(card, values)
      : null;
  const message = toMessage(answers);
  // A field that holds all of it says so itself.
  const split = isSplitSeedPhrase(fields, answers) && !answers.some(holdsSeedPhrase);
  // Every answer leaves the form here, after its check.
  const send = (values: string[]): void => {
    const checked = toMessage(values);
    if (canAsk && checked) onAsk(checked);
  };
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    send(answers);
  };
  // One choice is an answer by itself.
  const onlyChoice = fields.length === 1 && fields[0].type === 'choice';
  const onChoose = (index: number, value: string): void => {
    if (onlyChoice && toMessage([value])) send([value]);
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
                showsLabel={!onlyChoice || request !== null}
                disabled={!canAsk}
                onChoose={(value): void => onChoose(index, value)}
              />
            )
          : <Input key={field.label} {...props} />;
      })}
      {split && <Problem role='alert'>{SEED_PHRASE_ERROR}</Problem>}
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

const Choice = ({ field, answer, onChange, sends, showsLabel, disabled, onChoose }: FieldProps & {
  /** Choosing an option sends it at once. */
  sends: boolean;
  /** Set when the label is part of what is sent. */
  showsLabel: boolean;
  disabled: boolean;
  onChoose: (value: string) => void;
}): ReactElement => {
  const { label, options } = field;
  const [other, setOther] = useState(false);
  const error = answerError(field, answer);
  return (
    <Options role='group' aria-label={label}>
      {showsLabel && <span>{label}</span>}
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
                autoComplete='off'
                spellCheck={false}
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
