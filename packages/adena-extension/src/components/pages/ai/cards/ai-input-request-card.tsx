import {
  type InputField,
  type InputOption,
  type InputRequestCard,
  inputRequestMessage,
  readAmountAnswer,
} from '@adena-wallet/ai-sdk';
import { addressCandidates, hasSavedName } from '@common/ai/address-candidates';
import { holdsSeedPhrase } from '@common/ai/secret-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { addressValidationCheck } from '@common/utils/client-utils';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { FormEvent, ReactElement, useContext, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiButton } from '../ai-button';
import { AiIcon } from '../ai-icons';
import { AiSavedAddressContext } from '../ai-saved-address';
import { AddressOptions, AddressWallet } from './ai-address-options';
import { InputBox, OwnAnswer, Problem, secretError, SEED_PHRASE_ERROR } from './ai-own-answer';
import { AiCardProps } from './card-context';
import { CardNote, CardOptionText, CardPath, CardSection, SelectableOption } from './card-parts';

const GNOT_DECIMALS = 6;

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
    return options.some(({ value }) => value === answer) ? null : secretError(text);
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
  { card, latest, canAsk, onAsk, wallet, question: asked, fee }: Omit<AiCardProps<InputRequestCard>, 'onAsk'> & {
    /** Returns false when the chat refused the message. */
    onAsk: (message: string) => unknown;
    wallet?: AddressWallet;
    /** The estimated network fee of the known amount, in GNOT. */
    fee?: string;
  },
): ReactElement => {
  const { question, request, fields, knownAmount } = card;
  const saved = useContext(AiSavedAddressContext);
  // Kept here while the answer is on its way: the fields return when it is refused.
  const [answers, setAnswers] = useState<string[]>(() => fields.map(() => ''));
  // The chosen option of each field; null while its answer is typed.
  const [chosen, setChosen] = useState<(number | null)[]>(() => fields.map(() => null));
  // A second tap can come before the card hears that the first was taken.
  const sentRef = useRef(false);
  useEffect(() => {
    if (canAsk) sentRef.current = false;
  }, [canAsk]);
  if (!latest) return <Question>{question}</Question>;

  const setAnswer = (index: number, answer: string, option: number | null = null): void => {
    setAnswers(current => current.map((value, at) => (at === index ? answer : value)));
    setChosen(current => current.map((value, at) => (at === index ? option : value)));
  };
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
    if (!canAsk || !checked || sentRef.current) return;
    // A refused reply leaves the form open to another tap.
    sentRef.current = onAsk(checked) !== false;
  };
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    send(answers);
  };
  // One choice is an answer by itself.
  const onlyChoice = fields.length === 1 && fields[0].type === 'choice';
  const onChoose = (index: number, option: number): void => {
    const { value } = fields[index].options[option];
    if (onlyChoice && toMessage([value])) send([value]);
    else setAnswer(index, value, option);
  };

  // The name of a recipient this device does not have, while there is someone to offer instead.
  const missingName = ({ type, label, name }: InputField): string | undefined => {
    if (type !== 'address' || !name || !wallet?.savedRead || hasSavedName(saved, name)) return undefined;
    const { likely, others } = addressCandidates([name, label, question].join(' '), saved, wallet.recent);
    return likely.length + others.length > 0 ? name : undefined;
  };
  // With the address as the only field, a candidate is the whole answer.
  const onPick = fields.length === 1 && fields[0].type === 'address'
    ? (address: string): void => {
        setAnswer(0, address);
        send([address]);
      }
    : undefined;

  // Alone, the words about the name are the question.
  const isAsked = fields.length === 1 && missingName(fields[0]) !== undefined;

  return (
    <Form aria-label={question} onSubmit={onSubmit}>
      {!isAsked && <Question>{question}</Question>}
      {/* Not repeated under the words about the name when the user wrote it that way. */}
      {request !== null && !(isAsked && asked?.toLowerCase().includes(request.toLowerCase())) && (
        <CardNote>{request}</CardNote>
      )}
      {knownAmount && (
        <CardNote>
          {fee
            ? `Amount and fee are ready: ${knownAmount.value} ${knownAmount.unit}, fee ${fee} ${GNOT_TOKEN.symbol}.`
            : `Amount is ready: ${knownAmount.value} ${knownAmount.unit}.`}
        </CardNote>
      )}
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
                chosen={chosen[index]}
                onChoose={(option): void => onChoose(index, option)}
              />
            )
          : (
              <Input
                key={field.label}
                {...props}
                request={[field.name, request, question].join(' ')}
                wallet={wallet}
                missingName={missingName(field)}
                onPick={onPick}
                disabled={!canAsk}
              />
            );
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

const Input = ({ field, answer, onChange, request, wallet, missingName, onPick, disabled }: FieldProps & {
  request: string;
  wallet?: AddressWallet;
  missingName?: string;
  /** Choosing a candidate sends it at once. */
  onPick?: (address: string) => void;
  disabled: boolean;
}): ReactElement => {
  const [left, setLeft] = useState(false);
  const { type, label, unit } = field;
  const error = left ? answerError(field, answer) : null;
  const input = (
    <Field>
      <span>{type === 'address' ? `${label} (type or paste an address)` : label}</span>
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
  if (type !== 'address') return input;
  return (
    <Options role='group' aria-label={`Saved addresses: ${label}`}>
      <AddressOptions
        request={request}
        value={answer}
        wallet={wallet}
        missingName={missingName}
        sends={!!onPick}
        disabled={!!onPick && disabled}
        onChoose={onPick ?? onChange}
      />
      {input}
    </Options>
  );
};

const Choice = ({ field, answer, onChange, sends, showsLabel, disabled, chosen, onChoose }: FieldProps & {
  /** Choosing an option sends it at once. */
  sends: boolean;
  /** Set when the label is part of what is sent. */
  showsLabel: boolean;
  disabled: boolean;
  chosen: number | null;
  onChoose: (option: number) => void;
}): ReactElement => {
  const { label, options } = field;
  const error = answerError(field, answer);
  return (
    <Options role='group' aria-label={label}>
      {showsLabel && <span>{label}</span>}
      {options.map((option, index) => (
        <SelectableOption
          key={index}
          aria-pressed={sends ? undefined : chosen === index}
          disabled={disabled}
          onClick={(): void => onChoose(index)}
        >
          <OptionText option={option} />
          {sends && <AiIcon name='right' size={14} />}
        </SelectableOption>
      ))}
      <OwnAnswer
        label={label}
        value={chosen === null ? answer : ''}
        invalid={chosen === null && error !== null}
        onChange={onChange}
      />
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
