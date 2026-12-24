import type { RealmsCard } from '@adena-wallet/ai-sdk';
import { withoutRecipient } from '@common/ai/saved-addresses';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import React, { FormEvent, ReactElement, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiCard } from '../ai-button';
import { AiIcon, AiIconName } from '../ai-icons';
import { AiLabel } from '../ai-layout';
import { AiRow } from '../ai-row';
import { OwnAnswer, Problem, secretError } from './ai-own-answer';
import { AiCardProps } from './card-context';
import { CardNote, CardOption, CardOptionText, CardPath, CardSection } from './card-parts';
import { describeDifference } from './realm-difference';
import { RealmTag, toneOf } from './realm-tag';

const REALM_PATH = /^[a-z0-9.-]+\/[rp]\/\S+$/i;

export interface RealmUsage {
  count: number;
  /** All of the history was read. */
  complete: boolean;
  /** Nothing in it can have called the realm. */
  never: boolean;
}

/** What only the wallet knows of a realm; the service is never asked for it. */
export interface RealmCardWallet {
  networkName: string;
  /** How often any of them was called. Undefined while the history is not read. */
  usageOf: (paths: readonly string[]) => RealmUsage | undefined;
  onOpenScanner: (path: string) => void;
}

type RealmsProps = AiCardProps<RealmsCard> & { wallet?: RealmCardWallet };
type Item = RealmsCard['items'][number];

// Where a written path ends is read as the AI service reads it.
const inText = (path: string): RegExp =>
  new RegExp(`(?:https?://)?${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_/-])`, 'g');

const WRITTEN_PATH = /^gno\.land\/r(?:\/[a-zA-Z0-9_-]+)+$/;

/** The text with its one wrong path replaced, or null when it does not hold exactly one. */
const withRealm = ({ notFound }: RealmsCard, path: string, text: string): string | null => {
  // A saved address added to it earlier can be out of date by now, so it is not sent again.
  if (withoutRecipient(text) !== text) return null;
  // Only a path can be taken out of what the user wrote, never other words the card names.
  const [wrong, ...others] = [...new Set(notFound)]
    .filter(missing => WRITTEN_PATH.test(missing) && inText(missing).test(text));
  return wrong && others.length === 0 ? text.replace(inText(wrong), () => path) : null;
};

/** The message a chosen or typed realm sends; `question` is what the user wrote in that turn. */
export const realmMessage = (card: RealmsCard, path: string, question?: string): string => {
  const replaced = question ? withRealm(card, path, question) : null;
  if (replaced !== null) return replaced;
  return card.request ? `${card.request}\n\nRealm: ${path}` : `Use ${path}`;
};

/** Whether the card waits for the user to say which realm is meant. */
export const asksForRealm = ({ purpose }: RealmsCard): boolean => purpose === 'choose' || purpose === 'not_found';

const times = (count: number): string => (count === 1 ? 'once' : `${count} times`);

const usageText = (usage: RealmUsage | undefined): string | null => {
  if (!usage) return null;
  if (usage.count > 0) return `used ${times(usage.count)}${usage.complete ? '' : ' recently'}`;
  return usage.never ? 'never used' : null;
};

export const AiRealmsCard = (props: RealmsProps): ReactElement => {
  switch (props.card.purpose) {
    case 'info':
      return <RealmInfo {...props} />;
    case 'choose':
    case 'not_found':
      return <RealmChoice {...props} />;
    default:
      return <RealmList {...props} />;
  }
};

/** A card without a purpose. Choosing a realm only asks a new question with its full path. */
const RealmList = ({ card, latest, canAsk, onAsk }: RealmsProps): ReactElement => {
  // Kept here while the answer is on its way: the input returns when it is refused.
  const [answer, setAnswer] = useState('');
  return (
    <CardSection aria-label='Realms'>
      {card.items.map(({ path, app }) => (
        <CardOption key={path} onClick={(): void => onAsk(`Use ${path}`)}>
          <CardOptionText>
            <CardPath>{path}</CardPath>
            {app && <small>{app}</small>}
          </CardOptionText>
          <AiIcon name='right' size={14} />
        </CardOption>
      ))}
      {card.notFound.map((path, index) => (
        <AiCard key={index}>
          <CardOptionText>
            <AiLabel>Not found on this network</AiLabel>
            <CardPath>{path}</CardPath>
          </CardOptionText>
        </AiCard>
      ))}
      {latest && <OtherRealm answer={answer} canAsk={canAsk} onChange={setAnswer} onAsk={onAsk} />}
    </CardSection>
  );
};

const NotFoundBlocks = ({ card, wallet }: RealmsProps): ReactElement => (
  <>
    {card.notFound.map((path, index) => (
      <Block key={index}>
        <BlockHead>
          <AiLabel>Realm</AiLabel>
          <RealmTag $tone='not_found'>Not found</RealmTag>
        </BlockHead>
        <BlockPath>{path}</BlockPath>
        <BlockNote>{`No realm at this path on ${wallet?.networkName ?? 'this network'}`}</BlockNote>
      </Block>
    ))}
  </>
);

const BLOCK_TAGS = { verified: 'Verified on-chain', look_alike: 'Look-alike', exists: 'Exists on-chain' };

const nextIcon = (title: string): AiIconName => {
  if (/swap/i.test(title)) return 'swap';
  return /send/i.test(title) ? 'send' : 'app';
};

/** The first realm and the others of its app. A realm that only looks like one of them never counts. */
const appPaths = ([first, ...others]: Item[]): string[] => [
  first.path,
  ...others
    .filter(({ app, status }) => first.app !== null && app === first.app && status !== 'look_alike')
    .map(({ path }) => path),
];

const RealmInfo = (props: RealmsProps): ReactElement => {
  const { card, wallet, answer, onAsk, onOpenLink } = props;
  const [first] = card.items;
  const usage = first && wallet?.usageOf(appPaths(card.items));
  const { website, docs } = card.links ?? {};
  const used = usage && (usage.count > 0 || usage.never) ? usage : null;
  const links = [
    website && { label: 'Website', open: (): void => onOpenLink(website) },
    first && wallet && { label: 'GnoScan', open: (): void => wallet.onOpenScanner(first.path) },
    docs && { label: 'Docs', open: (): void => onOpenLink(docs) },
  ].filter((link): link is { label: string; open: () => void } => !!link);
  return (
    <Stack aria-label='Realms'>
      {card.items.map(({ path, app, status }) => (
        <Block key={path}>
          <BlockHead>
            <AiLabel>Realm</AiLabel>
            <RealmTag $tone={toneOf(status)}>{BLOCK_TAGS[status ?? 'exists']}</RealmTag>
          </BlockHead>
          <BlockPath>{path}</BlockPath>
          {app && <BlockNote>{app}</BlockNote>}
        </Block>
      ))}
      <NotFoundBlocks {...props} />
      {(answer || used) && (
        <Answer>
          {answer}
          {used && (
            <Usage>
              {used.count === 0
                ? 'You have never used it.'
                : (
                    <>
                      {'You used it '}
                      <strong>{times(used.count)}</strong>
                      {used.complete ? '.' : ' recently.'}
                    </>
                  )}
            </Usage>
          )}
        </Answer>
      )}
      {links.length > 0 && (
        <Links>
          {links.map(({ label, open }) => (
            <LinkButton key={label} $height={38} onClick={open}>
              {label}
              <AiIcon name='external' size={11} />
            </LinkButton>
          ))}
        </Links>
      )}
      {card.next && (
        <>
          <NextLabel>Next</NextLabel>
          {card.next.map(({ title, reason, prompt }, index) => (
            <AiRow
              key={index}
              icon={nextIcon(title)}
              title={title}
              description={reason}
              onClick={(): void => onAsk(prompt)}
            />
          ))}
        </>
      )}
    </Stack>
  );
};

/** Why each candidate is offered, beside its tag. */
const optionNote = (card: RealmsCard, { path, app, status }: Item, wallet?: RealmCardWallet): string => {
  if (status === 'look_alike') return 'Not in registry · similar name';
  const exists = status !== 'verified' && 'Exists on-chain';
  const rest = card.purpose === 'not_found' && card.notFound.length > 0
    ? ['Exists on-chain', describeDifference(path, card.notFound)]
    : [exists, app, usageText(wallet?.usageOf([path]))];
  return rest.filter(Boolean).join(' · ');
};

const RealmChoice = (props: RealmsProps): ReactElement => {
  const { card, wallet, answer, answering, latest, onAsk, question } = props;
  const missing = card.purpose === 'not_found';
  const { items, request } = card;
  return (
    <Stack aria-label='Realms'>
      {missing && (
        <Pill>
          <AiIcon name='blocked' size={13} />
          Not verified · realm not found
        </Pill>
      )}
      <NotFoundBlocks {...props} />
      {/* The wallet's words only when the service sent none, which would be in the user's language. */}
      {answer ?? (items.length > 0 && !answering && (
        <Answer>
          <Headline>
            {missing
              ? 'Did you mean one of these?'
              : items.length > 1 ? 'More than one realm matches.' : 'Is this the realm you mean?'}
          </Headline>
          {!missing && items.length > 1 && <Usage>Pick the one you mean.</Usage>}
        </Answer>
      ))}
      {items.length > 0 && (
        <CardSection as='div'>
          {items.map(item => (
            <Option key={item.path} onClick={(): void => onAsk(realmMessage(card, item.path, question))}>
              <OptionText>
                <CardPath>{item.path}</CardPath>
                <OptionNote>
                  {item.status === 'verified' && <RealmTag $tone='verified'>Verified</RealmTag>}
                  {item.status === 'look_alike' && <RealmTag $tone='look_alike'>Look-alike</RealmTag>}
                  <span>{optionNote(card, item, wallet)}</span>
                </OptionNote>
              </OptionText>
              <AiIcon name='right' size={14} />
            </Option>
          ))}
        </CardSection>
      )}
      {/* What a choice sends must be readable when it is not what the user wrote. */}
      {request && !question?.toLowerCase().includes(request.toLowerCase())
        // A replaced path sends the user's own words instead.
        && !(question && withRealm(card, '', question) !== null) && (
        <CardNote>{`Choosing or pasting a realm sends: ${request}`}</CardNote>
      )}
      {latest && !missing && items.length > 0 && <CardNote>None of these? Paste the full realm path below.</CardNote>}
    </Stack>
  );
};

const OtherRealm = ({ answer, canAsk, onChange, onAsk }: {
  answer: string;
  canAsk: boolean;
  onChange: (answer: string) => void;
  onAsk: (message: string) => void;
}): ReactElement => {
  const text = answer.trim();
  const error = secretError(text);
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (canAsk && text && !error) onAsk(REALM_PATH.test(text) ? `Use ${text}` : text);
  };
  return (
    <Form onSubmit={onSubmit}>
      <OwnAnswer label='Realm' value={answer} invalid={error !== null} onChange={onChange} />
      {error && <Problem role='alert'>{error}</Problem>}
      {text && <SendButton $primary disabled={!canAsk || error !== null}>Continue</SendButton>}
    </Form>
  );
};

const Form = styled(CardSection).attrs({ as: 'form' })``;

const SendButton = styled(AiButton).attrs({ type: 'submit' })``;

const Stack = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const Block = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 14px;
  background-color: ${getTheme('neutral', '_9')};
`;

const BlockHead = styled.div`
  ${mixins.flex({ direction: 'row', justify: 'space-between' })};
`;

const BlockPath = styled(CardPath)`
  line-height: 18px;
`;

const BlockNote = styled.span`
  font-size: 11.5px;
  line-height: 15px;
  overflow-wrap: anywhere;
  color: ${getTheme('neutral', '_3')};
`;

const Answer = styled.div`
  ${mixins.flex({ align: 'stretch' })};
  gap: 2px;
`;

const Headline = styled.p`
  font-size: 15px;
  font-weight: 600;
  line-height: 21px;
`;

const Usage = styled.p`
  font-size: 13px;
  line-height: 19px;
  color: ${getTheme('neutral', '_3')};

  strong {
    font-weight: 700;
  }
`;

const Links = styled.div`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 6px;
`;

const LinkButton = styled(AiButton)`
  gap: 5px;
`;

const NextLabel = styled(AiLabel)`
  margin-top: 4px;
`;

const Pill = styled.p`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  align-self: flex-start;
  height: 28px;
  gap: 6px;
  padding: 0 10px 0 8px;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_7')};

  svg {
    color: ${getTheme('red', '_4')};
  }
`;

const Option = styled(CardOption)`
  padding: 9px 10px 9px 12px;
`;

const OptionText = styled.span`
  ${mixins.flex({ align: 'stretch' })};
  flex: 1;
  min-width: 0;
  gap: 3px;
`;

const OptionNote = styled.span`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 6px;
  min-width: 0;
  font-size: 11.5px;
  line-height: 18px;
  color: ${getTheme('neutral', '_3')};

  > span:last-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;
