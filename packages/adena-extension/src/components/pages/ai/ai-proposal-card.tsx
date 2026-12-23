import type { ProposalDisplay, TransactionMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity } from '@common/ai/ai-activity';
import { RecipientCheck } from '@common/ai/recipient-check';
import { formatCoins, singleSend, transactionErrorText } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import BigNumber from 'bignumber.js';
import React, { ReactElement, ReactNode, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon, AiIconName } from './ai-icons';

export interface AiProposalCardProps {
  request: TransactionRequest;
  /** What the service adds for display; nothing here decides whether the user can sign. */
  display?: ProposalDisplay;
  activity?: AiActivity;
  /** Reading the activity has ended. Without one, this device does not know of an approval. */
  ready: boolean;
  /** What the wallet knows about the recipients; undefined while it is read. */
  recipients: RecipientCheck[] | undefined;
  onReview: (request: TransactionRequest) => Promise<void>;
  onOpenScanner: (hash: string) => void;
  /** Asks the AI for a new proposal like this one. */
  onAskAgain: () => void;
  onEdit: () => void;
}

const useNow = (until: number): number => {
  const [now, setNow] = useState(Date.now);
  const expired = now >= until;
  useEffect(() => {
    if (expired) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expired]);
  return now;
};

const expiryText = (milliseconds: number): string => {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'Expires in less than a minute';
  if (minutes < 60) return `Expires in ${minutes} min`;
  return `Expires in ${Math.floor(minutes / 60)} h`;
};

interface Review {
  opening: boolean;
  error: string | null;
  /** The user confirmed a new address. */
  checked: boolean;
  setChecked: (checked: boolean) => void;
  open: () => void;
}

/** Kept above the states: opening an approval shows another one before it can fail. */
const useReview = ({ request, onReview }: AiProposalCardProps): Review => {
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  const review = async (): Promise<void> => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    setError(null);
    try {
      await onReview(request);
    }
    catch (reason) {
      setError(transactionErrorText(reason));
    }
    finally {
      openingRef.current = false;
      setOpening(false);
    }
  };
  return {
    opening,
    error,
    checked,
    setChecked,
    open: () => {
      review().catch(console.warn);
    },
  };
};

/** Drawn from the checked transaction itself, not from what the AI wrote about it. */
export const AiProposalCard = (props: AiProposalCardProps): ReactElement | null => {
  const { request, activity, ready, onOpenScanner, onAskAgain, onEdit } = props;
  const now = useNow(request.expiresAt);
  const review = useReview(props);
  const expired = now >= request.expiresAt;
  const send = singleSend(request);

  const scanButton = (fill = true): ReactNode => activity?.hash && (
    <AiButton $fill={fill} $height={38} onClick={(): void => onOpenScanner(activity.hash ?? '')}>
      View on GnoScan ↗
    </AiButton>
  );

  if (!ready) return null;

  switch (activity?.state) {
    case 'confirmed':
      return (
        <Section>
          <Badge icon='shield' tone='good'>Confirmed on-chain</Badge>
          <Result
            title={send ? `${send.amount} sent` : 'Transaction confirmed'}
            text={send ? `to ${send.to}` : undefined}
          />
          {!send && <Messages request={request} />}
          <AiButtonRow>
            {scanButton()}
            {send && <AiButton $fill $height={38} onClick={onAskAgain}>Send again</AiButton>}
          </AiButtonRow>
        </Section>
      );
    case 'failed':
      return (
        <Section>
          <Badge icon='close' tone='bad'>Failed</Badge>
          <Result
            title={send ? 'Nothing was sent' : 'The transaction failed'}
            text='Its changes were not made. A network fee may still have been charged.'
          />
          <Messages request={request} />
          <AiButtonRow>
            <AiButton $primary $fill $height={38} onClick={onAskAgain}>Try again</AiButton>
            {scanButton()}
          </AiButtonRow>
        </Section>
      );
    case 'unknown':
      return (
        <Section>
          <Badge icon='warning' tone='warn'>Result not found</Badge>
          <Lead title='It may have been sent.' text='Check it before you ask for it again.' />
          <Messages request={request} />
          <AiButtonRow>{scanButton()}</AiButtonRow>
        </Section>
      );
    case 'submitted':
    case 'reviewing':
      return (
        <Section>
          <Badge icon='history'>
            {activity.state === 'submitted' ? 'Sent, waiting for the result' : 'Waiting for your approval'}
          </Badge>
          <Messages request={request} />
          <AiButtonRow>{scanButton()}</AiButtonRow>
        </Section>
      );
  }

  const rejected = activity?.state === 'rejected';
  if (expired) {
    return (
      <Section>
        <Badge icon='history'>Expired</Badge>
        <Lead
          title='This proposal is out of date.'
          text={rejected
            ? 'Nothing was sent. Check it again before you sign.'
            : 'If you already signed it, look in your transactions before you ask again.'}
        />
        <Messages request={request} />
        <AiButtonRow>
          <AiButton $primary={rejected} $fill onClick={onAskAgain}>Check again</AiButton>
          <AiButton onClick={onEdit}>Edit</AiButton>
        </AiButtonRow>
      </Section>
    );
  }
  return (
    <OpenProposal {...props} note={expiryText(request.expiresAt - now)} rejected={rejected} review={review} />
  );
};

const OpenProposal = ({
  request,
  display: { verification, estimatedOutput } = {},
  recipients,
  onEdit,
  note,
  rejected,
  review: { opening, error, checked, setChecked, open },
}: AiProposalCardProps & { note: string; rejected: boolean; review: Review }): ReactElement => {
  const newRecipients = recipients?.filter(({ sentCount }) => sentCount === 0) ?? [];
  const canReview = recipients !== undefined && (newRecipients.length === 0 || checked);

  return (
    <Section aria-label='Proposed transaction'>
      {newRecipients.length > 0
        ? (
            <>
              <Badge icon='warning' tone='warn'>New address</Badge>
              <Lead title={newRecipientTitle(newRecipients)} text='Check every character.' />
            </>
          )
        : (
            <>
              {recipients !== undefined && verification && (
                <Badge icon='shield' tone='good'>
                  {`Verified on-chain · block ${formatBlock(verification.blockHeight)}`}
                </Badge>
              )}
              <Lead title='Ready to review.' text='Adena never touches your keys. You approve.' />
            </>
          )}
      {newRecipients.some(({ lookAlike }) => lookAlike) && (
        <Warning role='alert'>
          <AiIcon name='warning' />
          It starts and ends like an address you have sent to, but it is a different one.
        </Warning>
      )}
      <Messages request={request} recipients={recipients} />
      {request.storageDeposit && (
        <>
          <Card>
            <Row
              name='Storage deposit (estimate)'
              value={formatCoins(`${request.storageDeposit.grossUgnot}${GNOT_TOKEN.denom}`)}
            />
          </Card>
          <Note>The approval screen shows the final storage deposit.</Note>
        </>
      )}
      {newRecipients.length > 0 && verification && (
        // Says nothing about who the recipient is, so it does not get the badge here.
        <Note>{`The transaction was simulated at block ${formatBlock(verification.blockHeight)}.`}</Note>
      )}
      {estimatedOutput && <EstimatedOutput output={estimatedOutput} />}
      <Note>{rejected ? `Not sent yet. ${note}` : note}</Note>
      {error && (
        <Warning role='alert'>
          <AiIcon name='warning' />
          {error}
        </Warning>
      )}
      {newRecipients.length > 0 && (
        <Check>
          <input
            type='checkbox'
            checked={checked}
            onChange={(event): void => setChecked(event.target.checked)}
          />
          I checked the full address
        </Check>
      )}
      <AiButtonRow>
        <AiButton
          $primary
          $fill
          disabled={opening || !canReview}
          onClick={open}
        >
          {opening ? 'Opening...' : recipients === undefined ? 'Checking the address...' : 'Review and sign'}
          {!opening && recipients !== undefined && <AiIcon name='right' size={14} />}
        </AiButton>
        <AiButton onClick={onEdit}>Edit</AiButton>
      </AiButtonRow>
    </Section>
  );
};

const formatBlock = (height: number): string => height.toLocaleString('en-US');

const EstimatedOutput = (
  { output: { token, amount, decimals } }: { output: NonNullable<ProposalDisplay['estimatedOutput']> },
): ReactElement => {
  const isGnot = token === GNOT_TOKEN.denom;
  const value = BigNumber(amount).shiftedBy(-decimals).toFormat();
  return (
    <>
      <Card>
        <Row name='You get (estimate)' value={isGnot ? `${value} ${GNOT_TOKEN.symbol}` : value} />
        {!isGnot && <LongRow name='Token' value={token} />}
      </Card>
      <Note>The amount can change. The minimum is in the transaction above.</Note>
    </>
  );
};

const newRecipientTitle = (recipients: RecipientCheck[]): string => {
  const plural = recipients.length > 1;
  if (!recipients.every(({ complete }) => complete)) {
    return plural ? 'Some addresses are not in your recent sends.' : 'This address is not in your recent sends.';
  }
  return plural ? 'You have never sent GNOT to some of these addresses.' : 'You have never sent GNOT to this address.';
};

const sentText = (check: RecipientCheck | undefined): string | null =>
  check && check.sentCount > 0
    ? `Sent ${check.sentCount === 1 ? 'once' : `${check.sentCount} times`}${check.complete ? '' : ' recently'}`
    : null;

const Messages = ({
  request: { messages },
  recipients,
}: {
  request: TransactionRequest;
  recipients?: RecipientCheck[];
}): ReactElement => (
  <>
    {messages.map((message, index) => (
      <Card key={index}><Message message={message} recipients={recipients} /></Card>
    ))}
  </>
);

const Message = ({
  message: { type, value },
  recipients,
}: {
  message: TransactionMessage;
  recipients?: RecipientCheck[];
}): ReactElement =>
  type === '/bank.MsgSend'
    ? (
        <>
          <LongRow
            name='To'
            tag={sentText(recipients?.find(({ address }) => address === value.to_address))}
            value={value.to_address}
          />
          <Row name='Amount' value={formatCoins(value.amount)} />
        </>
      )
    : (
        <>
          <LongRow name='Realm' value={value.pkg_path} />
          <Row name='Function' value={value.func} />
          {(value.args ?? []).map((arg, index) => <Row key={index} name={`Arg ${index + 1}`} value={arg} />)}
          {value.send && <Row name='Send' value={formatCoins(value.send)} />}
          {value.max_deposit && <Row name='Max deposit' value={formatCoins(value.max_deposit)} />}
        </>
      );

const Row = ({ name, value }: { name: string; value: string }): ReactElement => (
  <div>
    <dt>{name}</dt>
    <dd>{value || '""'}</dd>
  </div>
);

/** An address or a path, always in full. */
const LongRow = ({ name, value, tag }: { name: string; value: string; tag?: string | null }): ReactElement => (
  <div className='long'>
    <dt>
      {name}
      {tag && <Tag>{tag}</Tag>}
    </dt>
    <dd>{value}</dd>
  </div>
);

type Tone = 'good' | 'bad' | 'warn' | 'none';

const Badge = ({ icon, tone = 'none', children }: { icon: AiIconName; tone?: Tone; children: ReactNode }): ReactElement => (
  <BadgeBox role='status' $tone={tone}>
    <AiIcon name={icon} size={14} />
    {children}
  </BadgeBox>
);

const Lead = ({ title, text }: { title: string; text: string }): ReactElement => (
  <LeadBox>
    <b>{title}</b>
    <p>{text}</p>
  </LeadBox>
);

const Result = ({ title, text }: { title: string; text?: string }): ReactElement => (
  <LeadBox className='result'>
    <b>{title}</b>
    {text && <p>{text}</p>}
  </LeadBox>
);

const Section = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const Card = styled.dl`
  padding: 0 14px;
  border: 1px solid ${getTheme('neutral', '_7')};
  border-radius: 16px;
  background-color: ${getTheme('neutral', '_9')};

  > div {
    ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'space-between' })};
    gap: 12px;
    padding: 7px 0;
    font-size: 13px;
    line-height: 18px;
  }

  > div.long {
    ${mixins.flex({ align: 'stretch' })};
    gap: 2px;
  }

  > div + div {
    border-top: 1px solid ${getTheme('neutral', '_7')};
  }

  dt {
    ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
    flex-shrink: 0;
    gap: 6px;
    color: ${getTheme('neutral', '_3')};
  }

  dd {
    min-width: 0;
    font-weight: 600;
    text-align: right;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .long dd {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    text-align: left;
    word-break: break-all;
    color: ${getTheme('neutral', '_2')};
  }
`;

const Tag = styled.span`
  padding: 0 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_7')};
`;

const BadgeBox = styled.p<{ $tone: Tone }>`
  ${mixins.flex({ direction: 'row' })};
  align-self: flex-start;
  height: 28px;
  gap: 6px;
  padding: 0 10px;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 600;
  color: ${getTheme('neutral', '_2')};
  background-color: ${getTheme('neutral', '_7')};

  svg {
    color: ${({ $tone, theme }): string =>
      ({ good: theme.green._5, bad: theme.red._4, warn: theme.red._8, none: theme.neutral._3 })[$tone]};
  }
`;

const LeadBox = styled.div`
  b {
    font-size: 15px;
    font-weight: 600;
    line-height: 21px;
  }

  p {
    font-size: 13px;
    line-height: 19px;
    overflow-wrap: anywhere;
    color: ${getTheme('neutral', '_3')};
  }

  &.result b {
    font-size: 22px;
    font-weight: 700;
    line-height: 28px;
    overflow-wrap: anywhere;
  }
`;

const Note = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;

const Warning = styled.p`
  ${mixins.flex({ direction: 'row', align: 'flex-start', justify: 'flex-start' })};
  gap: 8px;
  font-size: 12.5px;
  line-height: 18px;
  color: ${getTheme('neutral', '_2')};

  svg {
    flex-shrink: 0;
    margin-top: 1px;
    color: ${getTheme('red', '_8')};
  }
`;

const Check = styled.label`
  ${mixins.flex({ direction: 'row', justify: 'flex-start' })};
  gap: 8px;
  font-size: 13px;
  line-height: 18px;
  cursor: pointer;
  color: ${getTheme('neutral', '_2')};

  input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: ${getTheme('primary', '_6')};
    cursor: pointer;
  }
`;
