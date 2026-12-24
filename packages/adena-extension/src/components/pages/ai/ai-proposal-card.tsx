import type { ProposalDisplay, TransactionMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { RecipientCheck } from '@common/ai/recipient-check';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import { formatCoins, singleSend, transactionErrorText } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import BigNumber from 'bignumber.js';
import React, { ReactElement, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon, AiIconName } from './ai-icons';
import { AiNameOfAddress, AiSavedAddressContext } from './ai-saved-address';

export interface AiReviewProps {
  sending: boolean;
  onApprove: (fee: AiTransactionFee) => void;
  onCancel: () => void;
}

export interface AiProposalCardProps {
  request: TransactionRequest;
  /** What the service adds for display; nothing here decides whether the user can sign. */
  display?: ProposalDisplay;
  activity?: AiActivity;
  /** It had expired and was checked again. */
  renewed?: boolean;
  /** Reading the activity has ended. Without one, this device does not know of an approval. */
  ready: boolean;
  /** What the wallet knows about the recipients; undefined while it is read. */
  recipients: RecipientCheck[] | undefined;
  /** Signs and sends it here. Throws when nothing was sent. */
  onSend: (request: TransactionRequest, fee: AiTransactionFee, signal: AbortSignal) => Promise<void>;
  /** The fees and the buttons to approve or cancel, shown after the user asked to sign. */
  renderReview: (review: AiReviewProps) => ReactNode;
  /** What the block says about a finished one. */
  renderResult: (activity: AiActivity) => ReactNode;
  onOpenScanner: (hash: string) => void;
  /** Asks the AI for a new proposal like this one. */
  onAskAgain: () => void;
  /** Checks an expired one again. Resolves to why it cannot be signed, or null. */
  onCheckAgain: (signal: AbortSignal) => Promise<string | null>;
  onEdit: () => void;
}

export const useNow = (until: number): number => {
  const [now, setNow] = useState(Date.now);
  const expired = now >= until;
  useEffect(() => {
    if (expired) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expired]);
  return now;
};

export const expiryText = (milliseconds: number): string => {
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 1) return 'Expires in less than a minute';
  if (minutes < 60) return `Expires in ${minutes} min`;
  return `Expires in ${Math.floor(minutes / 60)} h`;
};

interface Review {
  open: boolean;
  sending: boolean;
  error: string | null;
  /** The user confirmed a new address. */
  checked: boolean;
  setChecked: (checked: boolean) => void;
  start: () => void;
  approve: (fee: AiTransactionFee) => void;
  cancel: () => void;
}

/** Kept above the states: the record changes while the card still signs. */
const useReview = ({ request, onSend }: AiProposalCardProps): Review => {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);

  // A renewed proposal is reviewed from the start.
  const [expiresAt, setExpiresAt] = useState(request.expiresAt);
  if (expiresAt !== request.expiresAt) {
    setExpiresAt(request.expiresAt);
    setOpen(false);
    setError(null);
    setChecked(false);
  }

  // Leaving the chat stops it, unless its broadcast has started.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = async (fee: AiTransactionFee): Promise<void> => {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setSending(true);
    setError(null);
    try {
      await onSend(request, fee, controller.signal);
    }
    catch (reason) {
      if (!controller.signal.aborted) setError(transactionErrorText(reason));
    }
    finally {
      controllerRef.current = null;
      setSending(false);
      setOpen(false);
    }
  };
  return {
    open,
    sending,
    error,
    checked,
    setChecked,
    start: () => {
      setError(null);
      setOpen(true);
    },
    approve: (fee) => {
      send(fee).catch(console.warn);
    },
    cancel: () => {
      if (controllerRef.current) controllerRef.current.abort();
      else setOpen(false);
    },
  };
};

const useRecheck = (
  onCheckAgain: AiProposalCardProps['onCheckAgain'],
): { checking: boolean; error: string | null; start: () => void } => {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  // Leaving the chat must not ask the AI later.
  useEffect(() => () => controllerRef.current?.abort(), []);

  const start = (): void => {
    if (checking) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setChecking(true);
    setError(null);
    onCheckAgain(controller.signal)
      .then(setError, reason => setError(aiErrorText(reason)))
      .finally(() => setChecking(false));
  };
  return { checking, error, start };
};

/** Drawn from the checked transaction itself, not from what the AI wrote about it. */
export const AiProposalCard = (props: AiProposalCardProps): ReactElement | null => {
  const { request, activity, ready, renderResult, onOpenScanner, onAskAgain, onCheckAgain, onEdit } = props;
  const now = useNow(request.expiresAt);
  const review = useReview(props);
  const recheck = useRecheck(onCheckAgain);
  const expired = now >= request.expiresAt;
  const send = singleSend(request);

  const scanButton = (fill = true): ReactNode => activity?.hash && (
    <AiButton $fill={fill} $height={38} onClick={(): void => onOpenScanner(activity.hash ?? '')}>
      View on GnoScan ↗
    </AiButton>
  );

  if (!ready) return null;

  const signingHere = review.sending && activity?.state === 'reviewing';
  switch (signingHere ? undefined : activity?.state) {
    case 'confirmed':
      return (
        <AiSection>
          <AiBadge icon='shield' tone='good'>Confirmed on-chain</AiBadge>
          <Result
            title={send ? `${send.amount} sent` : 'Transaction confirmed'}
            text={send ? `to ${send.to}` : undefined}
          />
          {send && <AiNameOfAddress address={send.to} />}
          {activity?.hash && renderResult(activity)}
          {!send && <SignedDetails request={request} />}
          <AiButtonRow>
            {scanButton()}
            {send && <AiButton $fill $height={38} onClick={onAskAgain}>Send again</AiButton>}
          </AiButtonRow>
        </AiSection>
      );
    case 'failed':
      return (
        <AiSection>
          <AiBadge icon='close' tone='bad'>Failed</AiBadge>
          <Result
            title={send ? 'Nothing was sent' : 'The transaction failed'}
            text='Its changes were not made. A network fee may still have been charged.'
          />
          {activity?.hash && renderResult(activity)}
          <SignedDetails request={request} />
          <AiButtonRow>
            <AiButton $primary $fill $height={38} onClick={onAskAgain}>Try again</AiButton>
            {scanButton()}
          </AiButtonRow>
        </AiSection>
      );
    case 'unknown':
      return (
        <AiSection>
          <AiBadge icon='warning' tone='warn'>Result not found</AiBadge>
          <AiLead title='It may have been sent.' text='Check it before you ask for it again.' />
          <AiMessages request={request} />
          <AiButtonRow>{scanButton()}</AiButtonRow>
        </AiSection>
      );
    case 'submitted':
    case 'reviewing':
      return (
        <AiSection>
          <AiBadge icon='history'>
            {activity?.state === 'submitted' ? 'Sent, waiting for the result' : 'Being signed in another window'}
          </AiBadge>
          <AiMessages request={request} />
          <AiButtonRow>{scanButton()}</AiButtonRow>
        </AiSection>
      );
  }

  const rejected = activity?.state === 'rejected';
  if (expired && !review.sending) {
    return (
      <AiSection>
        <AiBadge icon='history'>Expired</AiBadge>
        <AiLead
          title='This proposal is out of date.'
          text={rejected
            ? 'Nothing was sent from this device. Check it again before you sign.'
            : 'If you already signed it, look in your transactions before you ask again.'}
        />
        <AiMessages request={request} />
        {recheck.error && (
          <AiWarning role='alert'>
            <AiIcon name='warning' />
            {recheck.error}
          </AiWarning>
        )}
        <AiButtonRow>
          <AiButton $primary={rejected} $fill disabled={recheck.checking} onClick={recheck.start}>
            {recheck.checking ? 'Checking...' : 'Check again'}
          </AiButton>
          <AiButton onClick={onEdit}>Edit</AiButton>
        </AiButtonRow>
      </AiSection>
    );
  }
  return (
    <OpenProposal {...props} note={expiryText(request.expiresAt - now)} rejected={rejected} review={review} />
  );
};

const OpenProposal = ({
  request,
  display: { verification, estimatedOutput } = {},
  activity,
  renewed,
  recipients,
  onEdit,
  renderReview,
  note,
  rejected,
  review: { open, sending, error, checked, setChecked, start, approve, cancel },
}: AiProposalCardProps & { note: string; rejected: boolean; review: Review }): ReactElement => {
  const newRecipients = recipients?.filter(({ sentCount }) => sentCount === 0) ?? [];
  const canReview = recipients !== undefined && (newRecipients.length === 0 || checked);

  return (
    <AiSection aria-label='Proposed transaction'>
      {newRecipients.length > 0
        ? (
            <>
              <AiBadge icon='warning' tone='warn'>New address</AiBadge>
              <AiLead title={newRecipientTitle(newRecipients)} text='Check every character.' />
            </>
          )
        : (
            <>
              {recipients !== undefined && verification && (
                <AiBadge icon='shield' tone='good'>
                  {`Verified on-chain · block ${formatBlock(verification.blockHeight)}`}
                </AiBadge>
              )}
              <AiLead title='Ready to review.' text='Adena never touches your keys. You approve.' />
            </>
          )}
      {/* A rejection here says nothing about other devices. */}
      {renewed && (!activity || rejected) && (
        <AiWarning>
          <AiIcon name='warning' />
          If you already signed it on another device, look in your transactions first. Signing it here sends it again.
        </AiWarning>
      )}
      {newRecipients.some(({ lookAlike }) => lookAlike) && (
        <AiWarning role='alert'>
          <AiIcon name='warning' />
          It starts and ends like an address you have sent to, but it is a different one.
        </AiWarning>
      )}
      <AiMessages request={request} recipients={recipients} />
      {request.storageDeposit && (
        <>
          <AiFacts>
            <AiFactRow
              name='Storage deposit (estimate)'
              value={formatCoins(`${request.storageDeposit.grossUgnot}${GNOT_TOKEN.denom}`)}
            />
          </AiFacts>
          {!open && <AiNote>You see the final storage deposit before you approve.</AiNote>}
        </>
      )}
      {newRecipients.length > 0 && verification && (
        // Says nothing about who the recipient is, so it does not get the badge here.
        <AiNote>{`The transaction was simulated at block ${formatBlock(verification.blockHeight)}.`}</AiNote>
      )}
      {estimatedOutput && <EstimatedOutput output={estimatedOutput} />}
      <AiNote>{rejected && !renewed ? `Not sent yet. ${note}` : note}</AiNote>
      {error && (
        <AiWarning role='alert'>
          <AiIcon name='warning' />
          {error}
        </AiWarning>
      )}
      {newRecipients.length > 0 && (
        <AiCheck>
          <input
            type='checkbox'
            checked={checked}
            disabled={open}
            onChange={(event): void => setChecked(event.target.checked)}
          />
          I checked the full address
        </AiCheck>
      )}
      {open
        ? renderReview({ sending, onApprove: approve, onCancel: cancel })
        : (
            <AiButtonRow>
              <AiButton $primary $fill disabled={!canReview} onClick={start}>
                {recipients === undefined ? 'Checking the address...' : 'Review and sign'}
                {recipients !== undefined && <AiIcon name='right' size={14} />}
              </AiButton>
              <AiButton onClick={onEdit}>Edit</AiButton>
            </AiButtonRow>
          )}
    </AiSection>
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
      <AiFacts>
        <AiFactRow name='You get (estimate)' value={isGnot ? `${value} ${GNOT_TOKEN.symbol}` : value} />
        {!isGnot && <AiLongRow name='Token' value={token} />}
      </AiFacts>
      <AiNote>The amount can change. The minimum is in the transaction above.</AiNote>
    </>
  );
};

export const newRecipientTitle = (recipients: RecipientCheck[]): string => {
  const plural = recipients.length > 1;
  if (!recipients.every(({ complete }) => complete)) {
    return plural ? 'Some addresses are not in your recent sends.' : 'This address is not in your recent sends.';
  }
  return plural ? 'You have never sent GNOT to some of these addresses.' : 'You have never sent GNOT to this address.';
};

export const sentText = (check: RecipientCheck | undefined): string | null =>
  check && check.sentCount > 0
    ? `Sent ${check.sentCount === 1 ? 'once' : `${check.sentCount} times`}${check.complete ? '' : ' recently'}`
    : null;

/** Folded: the result above says what it did. */
const SignedDetails = ({ request }: { request: TransactionRequest }): ReactElement => (
  <Details>
    <summary>What you signed</summary>
    <AiMessages request={request} />
  </Details>
);

export const AiMessages = ({
  request: { messages },
  recipients,
}: {
  request: Pick<TransactionRequest, 'messages'>;
  recipients?: RecipientCheck[];
}): ReactElement => (
  <>
    {messages.map((message, index) => (
      <AiFacts key={index}><Message message={message} recipients={recipients} /></AiFacts>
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
          <AiLongRow
            name='To'
            tag={sentText(recipients?.find(({ address }) => address === value.to_address))}
            value={value.to_address}
          />
          <AiFactRow name='Amount' value={formatCoins(value.amount)} />
        </>
      )
    : (
        <>
          <AiLongRow name='Realm' value={value.pkg_path} />
          <AiFactRow name='Function' value={value.func} />
          {(value.args ?? []).map((arg, index) => <Argument key={index} name={`Arg ${index + 1}`} value={arg} />)}
          {value.send && <AiFactRow name='Send' value={formatCoins(value.send)} />}
          <AiFactRow name='Max deposit' value={value.max_deposit ? formatCoins(value.max_deposit) : 'Not set'} />
        </>
      );

const Argument = ({ name, value }: { name: string; value: string }): ReactElement =>
  useContext(AiSavedAddressContext).some(({ address }) => address === value)
    ? <AiLongRow name={name} value={value} />
    : <AiFactRow name={name} value={value} />;

export const AiFactRow = ({ name, value }: { name: string; value: string }): ReactElement => (
  <div>
    <dt>{name}</dt>
    <dd>{value || '""'}</dd>
  </div>
);

/** An address or a path, always in full. */
export const AiLongRow = ({ name, value, tag }: { name: string; value: string; tag?: string | null }): ReactElement => (
  <div className='long'>
    <dt>
      {name}
      {tag && <Tag>{tag}</Tag>}
    </dt>
    <AiNameOfAddress address={value} />
    <dd>{value}</dd>
  </div>
);

type Tone = 'good' | 'bad' | 'warn' | 'none';

export const AiBadge = ({ icon, tone = 'none', children }: { icon: AiIconName; tone?: Tone; children: ReactNode }): ReactElement => (
  <BadgeBox role='status' $tone={tone}>
    <AiIcon name={icon} size={14} />
    {children}
  </BadgeBox>
);

export const AiLead = ({ title, text }: { title: string; text: string }): ReactElement => (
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

export const AiSection = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

export const AiFacts = styled.dl`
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

    small {
      display: block;
      font-size: 11px;
      font-weight: 400;
      line-height: 15px;
      color: ${getTheme('neutral', '_3')};
    }
  }

  .long dd {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    text-align: left;
    word-break: break-all;
    color: ${getTheme('neutral', '_2')};
  }
`;

const Details = styled.details`
  summary {
    font-size: 12px;
    line-height: 17px;
    cursor: pointer;
    color: ${getTheme('neutral', '_3')};
  }

  dl {
    margin-top: 6px;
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

export const AiNote = styled.p`
  font-size: 12px;
  line-height: 17px;
  color: ${getTheme('neutral', '_3')};
`;

export const AiWarning = styled.p`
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

export const AiCheck = styled.label`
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
