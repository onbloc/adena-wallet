import type { ProposalDisplay, TransactionMessage, TransactionRequest } from '@adena-wallet/ai-sdk';
import { AiActivity } from '@common/ai/ai-activity';
import { aiErrorText } from '@common/ai/ai-error-text';
import { RecipientCheck } from '@common/ai/recipient-check';
import { WRAPPED_GNOT } from '@common/ai/schedule-swap';
import type { AiTransactionFee } from '@common/ai/sign-ai-transaction';
import {
  approvalOf,
  approvedBefore,
  CallDisplay,
  compareApproval,
  describedCall,
  grantsSpending,
  isAddressText,
  isAmount,
  isSwapOutput,
  isWrongSpender,
  knownApp,
  mainCallIndex,
  SignedCall,
  SignedCallDisplay,
  signedMinimum,
  transferRecipient,
  withWrappedGnot,
  wrappedUgnot,
} from '@common/ai/signed-calls';
import {
  formatCoins,
  formatTokenAmount,
  shortenAddress,
  singleSend,
  TokenLookup,
  transactionErrorText,
} from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import { formatUSD } from '@common/utils/price-utils';
import type { RealmUse } from '@hooks/ai/use-ai-wallet-facts';
import mixins from '@styles/mixins';
import { getTheme } from '@styles/theme';
import BigNumber from 'bignumber.js';
import React, { ReactElement, ReactNode, useContext, useEffect, useRef, useState } from 'react';
import styled, { css } from 'styled-components';

import { AiButton, AiButtonRow } from './ai-button';
import { AiIcon, AiIconName } from './ai-icons';
import { AiLabel } from './ai-layout';
import { AiNameOfAddress, AiSavedAddressContext } from './ai-saved-address';
import { AiRealmBlock, AiValueRow, AiValueRows } from './ai-transaction-facts';

export interface AiReviewProps {
  sending: boolean;
  onApprove: (fee: AiTransactionFee) => void;
  onCancel: () => void;
}

/** `auto`: the card is open and nothing was clicked. `review`: the user went on to sign. */
export type AiEstimateRun = 'auto' | 'review' | null;

/** The wallet's own simulation of the proposal that is open. */
export interface AiEstimate {
  /** Null until it can be approved. */
  fee: AiTransactionFee | null;
  loading: boolean;
  /** Own GNOT and both storage amounts are in ugnot. */
  balance: number | null;
  storageDeposit: number;
  storageRefund: number;
  error: string | null;
  /** The latest simulation passed; the fee may be an earlier one's. */
  simulationPassed: boolean;
  usesDevice: boolean;
  /** USD for one GNOT, when the wallet has its own price. */
  gnotPrice: number | null;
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
  /** The last proposal of the latest turn; only that one is estimated before the user asks to sign. */
  latest?: boolean;
  tokens?: TokenLookup;
  realmUses?: (path: string) => RealmUse;
  /** Signs and sends it here. Throws when nothing was sent. */
  onSend: (request: TransactionRequest, fee: AiTransactionFee, signal: AbortSignal) => Promise<void>;
  /** Simulates the proposal when it is run; `render` gets null while there is no simulation. */
  renderEstimate: (
    run: AiEstimateRun,
    render: (estimate: AiEstimate | null, refresh: () => void) => ReactElement,
  ) => ReactNode;
  /** The buttons to approve or cancel, shown after the user asked to sign. */
  renderReview: (review: AiReviewProps & { estimate: AiEstimate | null }) => ReactNode;
  /** The whole card of a confirmed one. */
  renderConfirmed: (activity: AiActivity) => ReactNode;
  /** What the block says about a failed one. */
  renderResult: (activity: AiActivity) => ReactNode;
  /** What can be done after a failed one. */
  renderFailedNext?: (activity: AiActivity) => ReactNode;
  /** Takes the place of a proposal that can no longer be verified, so it cannot be signed. */
  stopped?: ReactNode;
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
  const { latest = false, display, stopped, renderEstimate, renderConfirmed, renderFailedNext } = props;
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
      return activity ? <>{renderConfirmed(activity)}</> : null;
    case 'failed':
      return (
        <AiSection>
          <AiBadge icon='close' tone='bad'>Failed</AiBadge>
          <AiResult
            title={send ? 'Nothing was sent' : 'The transaction failed'}
            text='Its changes were not made. A network fee may still have been charged.'
          />
          {activity?.hash && renderResult(activity)}
          <SignedDetails request={request} />
          <AiButtonRow>
            <AiButton $primary $fill $height={38} onClick={onAskAgain}>Try again</AiButton>
            {scanButton()}
          </AiButtonRow>
          {activity && renderFailedNext?.(activity)}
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

  if (stopped) return <>{stopped}</>;

  const rejected = activity?.state === 'rejected';
  if (expired && !review.sending) {
    return (
      <AiSection>
        <ExpiredBadge checkedAt={display?.verification?.checkedAt} />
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
  const open = latest && !expired && (!activity || rejected);
  const run: AiEstimateRun = review.open ? 'review' : open ? 'auto' : null;
  return (
    <>
      {renderEstimate(run, (estimate, refresh) => (
        <OpenProposal
          {...props}
          estimate={estimate}
          refresh={refresh}
          note={expiryText(request.expiresAt - now)}
          rejected={rejected}
          review={review}
        />
      ))}
    </>
  );
};

const OpenProposal = ({
  request,
  display = {},
  activity,
  renewed,
  recipients,
  tokens = gnotOnly,
  realmUses,
  estimate,
  refresh,
  onEdit,
  renderReview,
  note,
  rejected,
  review: { open, sending, error, checked, setChecked, start, approve, cancel },
}: AiProposalCardProps & {
  estimate: AiEstimate | null;
  refresh: () => void;
  note: string;
  rejected: boolean;
  review: Review;
}): ReactElement => {
  const { verification, estimatedOutput, calls } = display;
  const newRecipients = recipients?.filter(({ sentCount }) => sentCount === 0) ?? [];
  const canReview = recipients !== undefined && (newRecipients.length === 0 || checked);
  // The estimate goes on while it signs; what is shown must stay what was approved.
  const [approved, setApproved] = useState<AiEstimate | null>(null);
  const shown = sending && approved ? approved : estimate;
  const [message] = request.messages;
  const single = request.messages.length === 1;
  const main = mainCallIndex(request, calls);
  const mainMessage = main === null ? null : request.messages[main];
  const call = mainMessage?.type === '/vm.m_call' ? mainMessage.value : null;
  const callDisplay = main === null ? null : describedCall(request, calls, main);
  const lookup = withWrappedGnot(tokens);
  const swap = call !== null && swapArguments(call.args ?? [], callDisplay) !== null;
  const fees = feeRows(request, shown);
  // Not so for an account that has sent nothing, until the user goes on to sign.
  const simulated = estimate !== null && Boolean(estimate.loading || estimate.fee || estimate.error);
  // Green is the wallet's latest simulation only; otherwise the check is named as the service's.
  const passed = Boolean(shown?.fee && shown.simulationPassed);
  const badgeText = passed
    ? 'Simulation passed in Adena'
    : verification && `Checked by the AI service · block ${formatBlock(verification.blockHeight)}`;
  const badge = newRecipients.length === 0 && recipients !== undefined && badgeText;

  return (
    <AiSection aria-label='Proposed transaction'>
      {newRecipients.length > 0 && (
        <>
          <AiBadge icon='warning' tone='warn'>New address</AiBadge>
          <AiLead title={newRecipientTitle(newRecipients)} text='Check every character.' />
        </>
      )}
      {badge && (
        <AiBadge
          icon={passed ? 'check' : 'history'}
          tone={passed ? 'good' : 'none'}
          details={<AiMessages request={request} recipients={recipients} />}
        >
          {badge}
        </AiBadge>
      )}
      {newRecipients.length === 0 && !call && (
        <AiLead
          title={single ? 'Ready to send.' : 'Ready to review.'}
          text='Adena never touches your keys. You approve.'
        />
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
          It starts and ends like an address from a previous transaction, but it is a different one.
        </AiWarning>
      )}
      {call
        ? (
            <>
              <AiRealmBlock
                path={call.pkg_path}
                known={knownApp(call.pkg_path) !== null}
                summary={realmSummary(call.func, knownApp(call.pkg_path), realmUses?.(call.pkg_path))}
              />
              <AiValueRows>
                <CallRows
                  call={call}
                  owner={request.owner}
                  display={callDisplay}
                  estimatedOutput={estimatedOutput}
                  tokens={lookup}
                  full={open}
                  gnotPrice={shown?.gnotPrice ?? null}
                  recipients={recipients}
                />
                {fees}
              </AiValueRows>
              {main !== null && !single && (
                <OtherMessages
                  request={request}
                  main={main}
                  calls={calls}
                  tokens={lookup}
                  recipients={recipients}
                  full={open}
                />
              )}
              {!badge && calls && callDisplay && <AllArguments request={request} />}
            </>
          )
        : single && message.type === '/bank.MsgSend' && newRecipients.length === 0
          ? (
              <AiValueRows>
                <SendRows
                  to={message.value.to_address}
                  amount={message.value.amount}
                  recipient={recipients?.find(({ address }) => address === message.value.to_address)}
                  full={open}
                  gnotPrice={shown?.gnotPrice ?? null}
                />
                {fees}
              </AiValueRows>
            )
          : (
              <>
                <AiMessages request={request} recipients={recipients} />
                {fees && <AiValueRows aria-label='Fees'>{fees}</AiValueRows>}
              </>
            )}
      {/* Beside a main call, OtherMessages warns for each approval. */}
      {(main === null || single)
        && request.messages.some((each, index) => grantsSpending(each, describedCall(request, calls, index), lookup))
        && <ApprovalNote kind='later' />}
      {request.storageDeposit && !simulated && <AiNote>You see the final storage deposit before you approve.</AiNote>}
      {newRecipients.length > 0 && verification && (
        // Says nothing about who the recipient is, so it does not get the badge here.
        <AiNote>{`The AI service simulated it at block ${formatBlock(verification.blockHeight)}.`}</AiNote>
      )}
      {estimatedOutput && !swap && call && isSwapOutput(call, estimatedOutput.token) && !signedMinimum(call) && (
        <EstimatedOutput output={estimatedOutput} tokens={lookup} />
      )}
      {shown?.error && !sending && (
        <AiWarning role='alert'>
          <AiIcon name='warning' />
          {shown.error}
        </AiWarning>
      )}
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
        ? renderReview({
            estimate: shown,
            sending,
            onApprove: (fee) => {
              setApproved(estimate);
              approve(fee);
            },
            onCancel: cancel,
          })
        : (
            <AiButtonRow>
              <AiButton
                $primary
                $fill
                disabled={!canReview}
                onClick={(): void => {
                  // An open card may have been read a while ago.
                  refresh();
                  start();
                }}
              >
                {recipients === undefined ? 'Checking the address...' : 'Review and sign'}
                {recipients !== undefined && <AiIcon name='right' size={14} />}
              </AiButton>
              <AiButton onClick={onEdit}>Edit</AiButton>
            </AiButtonRow>
          )}
      <AiNote>{rejected && !renewed ? `Not sent yet. ${note}` : note}</AiNote>
    </AiSection>
  );
};

const gnotOnly: TokenLookup = path =>
  (path === GNOT_TOKEN.denom ? { symbol: GNOT_TOKEN.symbol, decimals: GNOT_TOKEN.decimals } : null);

const formatBlock = (height: number): string => height.toLocaleString('en-US');

const ugnot = (amount: number | string): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

/** The dollar value of a plain GNOT amount. */
const usdText = (coins: string, price: number | null): string | null => {
  const [, amount] = /^(\d+)ugnot$/.exec(coins) ?? [];
  return amount && price ? formatUSD(BigNumber(amount).shiftedBy(-GNOT_TOKEN.decimals).times(price).toNumber()) : null;
};

/** What is left after a proposal of sends only; null while any part is unknown. */
const balanceAfter = (
  { messages, owner }: TransactionRequest,
  { fee, balance, storageDeposit, storageRefund }: AiEstimate,
): number | null => {
  if (!fee || balance === null) return null;
  let sent = BigNumber(0);
  for (const message of messages) {
    if (message.type !== '/bank.MsgSend') return null;
    if (message.value.to_address === owner) continue;
    sent = sent.plus(/(?:^|,)(\d+)ugnot(?=,|$)/.exec(message.value.amount)?.[1] ?? 0);
  }
  const left = BigNumber(balance).minus(sent).minus(fee.gasFee).minus(storageDeposit).plus(storageRefund);
  return left.isNegative() ? null : left.toNumber();
};

/** The wallet's own estimate; before it runs, only what the service says about storage. */
const feeRows = (request: TransactionRequest, estimate: AiEstimate | null): ReactElement | null => {
  if (!estimate) {
    return request.storageDeposit
      ? <AiValueRow name='Storage deposit (estimate)' value={ugnot(request.storageDeposit.grossUgnot)} />
      : null;
  }
  const { fee, loading, storageDeposit, storageRefund } = estimate;
  // Every row that can get a value is there from the start, so the buttons below do not move.
  const calls = request.messages.some(({ type }) => type === '/vm.m_call');
  const left = balanceAfter(request, estimate);
  const pending = loading ? 'Calculating...' : '-';
  const storageText = (amount: number): string => (amount > 0 || fee ? ugnot(amount) : pending);
  // A node now and then leaves the storage out of a simulation, so a zero does not replace the service's amount.
  const serviceDeposit = storageDeposit === 0 ? request.storageDeposit : undefined;
  return (
    <>
      <AiValueRow name='Network fee' value={fee ? ugnot(fee.gasFee) : pending} />
      {serviceDeposit
        ? <AiValueRow name='Storage deposit (estimate)' value={ugnot(serviceDeposit.grossUgnot)} />
        : (calls || storageDeposit > 0) && <AiValueRow name='Storage deposit' value={storageText(storageDeposit)} />}
      {(calls || storageRefund > 0) && <AiValueRow name='Storage deposit refund' value={storageText(storageRefund)} />}
      {!calls && <AiValueRow name='Balance after' value={left === null ? pending : ugnot(left)} />}
    </>
  );
};

const SendRows = ({ to, amount, recipient, full, gnotPrice }: {
  to: string;
  amount: string;
  recipient: RecipientCheck | undefined;
  full: boolean;
  gnotPrice: number | null;
}): ReactElement => (
  <>
    <AiToRow address={to} recipient={recipient} full={full} />
    <AiValueRow name='Amount' prefix={usdText(amount, gnotPrice)} value={formatCoins(amount)} />
  </>
);

type ArgumentToken = NonNullable<CallDisplay['args'][number]['token']>;

type Amount = { raw: string; token: ArgumentToken };

/**
 * What a call spends and at least receives. Null unless the service says what every
 * amount is for and one is the signed minimum, so the shorter rows never leave it out.
 */
const swapArguments = (
  args: readonly string[],
  display: SignedCallDisplay | null,
): { pays: Amount[]; min: Amount } | null => {
  if (!display?.complete) return null;
  const pays: Amount[] = [];
  const mins: Amount[] = [];
  for (const [index, { role, token }] of display.args.entries()) {
    if (role === null && token === null) continue;
    const raw = args[index] ?? '';
    if (role === null || token === null || !isAmount(raw)) return null;
    (role === 'pay' ? pays : mins).push({ raw, token });
  }
  return pays.length > 0 && mins.length === 1 ? { pays, min: mins[0] } : null;
};

const realmSummary = (func: string, app: string | null, use: RealmUse | undefined): string =>
  [
    app,
    `function ${func}`,
    use && use.count > 0
    && `used ${use.count === 1 ? 'once' : `${use.count} times`}${use.complete ? '' : ' recently'}`,
  ].filter(Boolean).join(' · ');

/** The signed minimum leads; the service's estimate only stands under it. */
const ReceiveRow = ({ minimum, estimated, path }: {
  minimum: string;
  estimated: string | null;
  path: string | null;
}): ReactElement => (
  <AiValueRow
    name='You receive'
    value={`at least ${minimum}`}
    sub={[estimated && `est. ${estimated}`, path].filter(Boolean).join(' · ')}
  />
);

/** The values are the signed ones; the service only names them. */
const CallRows = ({ call, owner, display, estimatedOutput, tokens, gnotPrice, full, recipients }: {
  call: SignedCall;
  owner: string;
  display: SignedCallDisplay | null;
  estimatedOutput: ProposalDisplay['estimatedOutput'];
  tokens: TokenLookup;
  gnotPrice: number | null;
  /** The user is about to sign, so nothing signed is left out. */
  full: boolean;
  recipients: RecipientCheck[] | undefined;
}): ReactElement => {
  const args = call.args ?? [];
  const paid = transferRecipient({ type: '/vm.m_call', value: call });
  const swap = swapArguments(args, display);
  const maxDeposit = (
    <AiValueRow name='Max deposit' value={call.max_deposit ? formatCoins(call.max_deposit) : 'Not set'} />
  );
  // A symbol alone does not tell two tokens apart.
  const pathOf = (path: string, known: boolean): string | null =>
    (!known || (full && path !== GNOT_TOKEN.denom) ? path : null);
  const approval = approvalOf({ type: '/vm.m_call', value: call });
  if (approval) {
    return (
      <>
        <ApprovalRows spender={approval.spender} amount={approvedText(approval.amount, display, tokens)} />
        {call.send && <AiValueRow name='Send' value={formatCoins(call.send)} />}
        {maxDeposit}
      </>
    );
  }
  if (swap) {
    const { pays, min } = swap;
    const minimum = formatTokenAmount(min.raw, min.token, tokens);
    // An estimate of another asset would read as the signed minimum's, so it is left out.
    const estimated = estimatedOutput?.token === min.token.path && estimatedOutput.decimals === min.token.decimals
      ? formatTokenAmount(estimatedOutput.amount, min.token, tokens)
      : null;
    // Then the minimum is told apart by its path, before review too.
    const otherAsset = Boolean(estimatedOutput) && !estimated && min.token.path !== GNOT_TOKEN.denom;
    const minimumPath = otherAsset ? min.token.path : pathOf(min.token.path, minimum.known);
    // Coins already listed as paid are not listed twice.
    // With the wrapper as input they are not what is paid, but come on top of it.
    const sendsPay = pays.length === 1 && pays[0].token.path === GNOT_TOKEN.denom && !args.includes(WRAPPED_GNOT)
      && call.send === `${pays[0].raw}${GNOT_TOKEN.denom}`;
    return (
      <>
        {pays.map(({ raw, token }, index) => {
          const { text, known } = formatTokenAmount(raw, token, tokens);
          return (
            <AiValueRow
              key={index}
              name='You pay'
              prefix={usdText(`${raw}${token.path}`, gnotPrice)}
              value={text}
              sub={pathOf(token.path, known)}
            />
          );
        })}
        {call.send && !sendsPay && <AiValueRow name='Send' value={formatCoins(call.send)} />}
        {args.map((raw, index) => {
          const { name, role } = display?.args[index] ?? {};
          const label = name ?? `Arg ${index + 1}`;
          if (role) return null;
          if (isAddressText(raw) && raw !== owner) return <AiLongRow key={index} name={label} value={raw} />;
          return full ? <Argument key={index} name={label} value={raw} row={AiValueRow} /> : null;
        })}
        <ReceiveRow minimum={minimum.text} estimated={estimated?.text ?? null} path={minimumPath} />
        {full && maxDeposit}
      </>
    );
  }
  // The service left the swap undescribed: its estimate still goes under the signed minimum,
  // both scaled only by the wallet's own metadata.
  const least = estimatedOutput && isSwapOutput(call, estimatedOutput.token) ? signedMinimum(call) : null;
  let receive: ReactElement | null = null;
  if (estimatedOutput && least) {
    const token = { path: least.path, decimals: tokens(least.path)?.decimals ?? 0 };
    const minimum = formatTokenAmount(least.raw, token, tokens);
    receive = (
      <ReceiveRow
        minimum={minimum.text}
        estimated={formatTokenAmount(estimatedOutput.amount, token, tokens).text}
        path={pathOf(least.path, minimum.known)}
      />
    );
  }
  return (
    <>
      {args.map((raw, index) => {
        const { name, token } = display?.args[index] ?? {};
        const label = name ?? `Arg ${index + 1}`;
        if (index === 0 && paid) return <RecipientRow key={index} name={label} address={paid} recipients={recipients} />;
        if (token && isAmount(raw)) {
          const { text, known } = formatTokenAmount(raw, token, tokens);
          return <AiValueRow key={index} name={label} value={text} sub={pathOf(token.path, known)} />;
        }
        return <Argument key={index} name={label} value={raw} row={AiValueRow} />;
      })}
      {call.send && <AiValueRow name='Send' value={formatCoins(call.send)} />}
      {receive}
      {maxDeposit}
    </>
  );
};

/** What is signed beside the main call, in its order. A message that has no words here is shown as it is. */
const OtherMessages = ({ request, main, calls, tokens, recipients, full }: {
  request: TransactionRequest;
  main: number;
  calls: ProposalDisplay['calls'];
  tokens: TokenLookup;
  recipients: RecipientCheck[] | undefined;
  /** The user is about to sign, so nothing signed is left out. */
  full: boolean;
}): ReactElement => (
  <OtherSection aria-label='Also in this transaction'>
    <AiLabel>Also in this transaction</AiLabel>
    {request.messages.map((message, index) => {
      if (index === main) return null;
      const wrapped = wrappedUgnot(message);
      const approval = approvalOf(message);
      if (message.type !== '/vm.m_call' || (wrapped === null && !approval)) {
        return (
          <React.Fragment key={index}>
            <AiFacts><Message message={message} recipients={recipients} /></AiFacts>
            {message.type === '/vm.m_call' && message.value.func === 'Approve' && <ApprovalNote kind='unmatched' />}
          </React.Fragment>
        );
      }
      const { pkg_path, func, send, max_deposit } = message.value;
      const source = `${pkg_path} · ${func}`;
      return (
        <React.Fragment key={index}>
          <AiValueRows>
            {wrapped !== null && <AiValueRow name='Wrap GNOT' value={ugnot(wrapped)} sub={source} />}
            {approval && (
              <>
                <ApprovalRows
                  spender={approval.spender}
                  amount={approvedText(approval.amount, describedCall(request, calls, index), tokens)}
                  sub={source}
                />
                {send && <AiValueRow name='Send' value={formatCoins(send)} />}
              </>
            )}
            {(max_deposit || full) && (
              <AiValueRow name='Max deposit' value={max_deposit ? formatCoins(max_deposit) : 'Not set'} />
            )}
          </AiValueRows>
          {grantsSpending(message, describedCall(request, calls, index), tokens) && approval && (
            <ApprovalWarning request={request} index={index} main={main} approval={approval} />
          )}
        </React.Fragment>
      );
    })}
  </OtherSection>
);

const ApprovalRows = ({ spender, amount, sub }: { spender: string; amount: string; sub?: string }): ReactElement => (
  <>
    <AiValueRow name='Approve spending' prefix='up to' value={amount} sub={sub} />
    <AiLongRow name='Spender' value={spender} />
  </>
);

const approvedText = (amount: string, described: CallDisplay | null, tokens: TokenLookup): string => {
  const token = described?.args[1]?.token;
  return token ? formatTokenAmount(amount, token, tokens).text : `${BigNumber(amount).toFormat()} base units`;
};

const ApprovalWarning = ({ request, index, main, approval: { spender } }: {
  request: TransactionRequest;
  index: number;
  main: number;
  approval: { spender: string };
}): ReactElement | null => {
  const approve = request.messages[index];
  const paying = request.messages[main];
  if (approve.type !== '/vm.m_call' || paying.type !== '/vm.m_call') return null;
  const realm = approve.value.pkg_path;
  // After the main call all of it stays approved.
  const result = index > main || isWrongSpender(spender, paying.value)
    ? 'unmatched'
    : compareApproval({ realm, amount: approvedBefore(request, main, realm) }, paying.value);
  if (result === 'covered') return null;
  return <ApprovalNote kind={result === 'unknown' ? 'later' : result} />;
};

const APPROVAL_NOTES = {
  more: 'This approves more than you pay here. The spender can take the rest later.',
  unmatched: 'This approval does not match what you pay here. Check the spender and the amount.',
  /** The wallet cannot tell what is paid with it. */
  later: 'The spender can take what is approved here later. Check the spender and what it covers.',
};

const ApprovalNote = ({ kind }: { kind: keyof typeof APPROVAL_NOTES }): ReactElement => (
  <AiWarning role='note'>
    <AiIcon name='warning' />
    {APPROVAL_NOTES[kind]}
  </AiWarning>
);

/** The signed message as it is, for what the rows leave out. */
const AllArguments = ({ request }: { request: TransactionRequest }): ReactElement => (
  <Details>
    <summary>All arguments</summary>
    <AiMessages request={request} />
  </Details>
);

/** Only for a swap that signs no minimum, so nothing here reads as one. */
const EstimatedOutput = ({ output: { token, amount, decimals }, tokens }: {
  output: NonNullable<ProposalDisplay['estimatedOutput']>;
  tokens: TokenLookup;
}): ReactElement => {
  const { text, known } = formatTokenAmount(amount, { path: token, decimals }, tokens);
  // Nothing here is signed, so without its own metadata the wallet scales it as the service says.
  const value = known ? text : BigNumber(amount).shiftedBy(-decimals).toFormat();
  return (
    <>
      <AiFacts>
        <AiFactRow name='You get (estimate)' value={value} />
        {token !== GNOT_TOKEN.denom && <AiLongRow name='Token' value={token} />}
      </AiFacts>
      <AiNote>The amount can change.</AiNote>
    </>
  );
};

export const newRecipientTitle = (recipients: RecipientCheck[]): string => {
  const plural = recipients.length > 1;
  if (!recipients.every(({ complete }) => complete)) {
    // A token may have been sent from another screen.
    const sends = recipients.some(({ token }) => token) ? 'GNOT sends' : 'sends';
    return plural ? `Some addresses are not in your recent ${sends}.` : `This address is not in your recent ${sends}.`;
  }
  return plural ? 'You have never sent GNOT to some of these addresses.' : 'You have never sent GNOT to this address.';
};

export const sentText = (check: RecipientCheck | undefined): string | null => {
  if (!check || check.sentCount === 0) return null;
  if (check.token) return 'Sent before';
  return `Sent ${check.sentCount === 1 ? 'once' : `${check.sentCount} times`}${check.complete ? '' : ' recently'}`;
};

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
  message,
  recipients,
}: {
  message: TransactionMessage;
  recipients?: RecipientCheck[];
}): ReactElement => {
  if (message.type === '/bank.MsgSend') {
    const { to_address, amount } = message.value;
    return (
      <>
        <RecipientRow name='To' address={to_address} recipients={recipients} />
        <AiFactRow name='Amount' value={formatCoins(amount)} />
      </>
    );
  }
  const { pkg_path, func, args, send, max_deposit } = message.value;
  const paid = transferRecipient(message);
  return (
    <>
      <AiLongRow name='Realm' value={pkg_path} />
      <AiFactRow name='Function' value={func} />
      {(args ?? []).map((arg, index) => (index === 0 && paid
        ? <RecipientRow key={index} name='Arg 1' address={paid} recipients={recipients} />
        : <Argument key={index} name={`Arg ${index + 1}`} value={arg} />))}
      {send && <AiFactRow name='Send' value={formatCoins(send)} />}
      <AiFactRow name='Max deposit' value={max_deposit ? formatCoins(max_deposit) : 'Not set'} />
    </>
  );
};

/** Who gets paid, in full, with how often it was before. */
const RecipientRow = ({ name, address, recipients }: {
  name: string;
  address: string;
  recipients: RecipientCheck[] | undefined;
}): ReactElement => (
  <AiLongRow name={name} tag={sentText(recipients?.find(check => check.address === address))} value={address} />
);

const Argument = ({ name, value, row: Row = AiFactRow }: {
  name: string;
  value: string;
  row?: (props: { name: string; value: string }) => ReactElement;
}): ReactElement =>
  useContext(AiSavedAddressContext).some(({ address }) => address === value)
    ? <AiLongRow name={name} value={value} />
    : <Row name={name} value={value} />;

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

export const AiBadge = ({ icon, tone = 'none', children, details }: {
  icon: AiIconName;
  tone?: Tone;
  children: ReactNode;
  /** Unfolds under the badge. */
  details?: ReactNode;
}): ReactElement => {
  const [open, setOpen] = useState(false);
  const content = (
    <>
      <AiIcon name={icon} size={14} />
      {children}
    </>
  );
  if (!details) return <BadgeBox role='status' $tone={tone}>{content}</BadgeBox>;
  return (
    <>
      <BadgeButton type='button' $tone={tone} aria-expanded={open} onClick={(): void => setOpen(!open)}>
        {content}
        <AiIcon name={open ? 'up' : 'down'} size={12} />
      </BadgeButton>
      {open && details}
    </>
  );
};

const AGO_TICK_MS = 30_000;

/** Null when the clocks do not agree or it was just now. */
export const checkedAgoText = (milliseconds: number): string | null => {
  const minutes = Math.floor(milliseconds / 60_000);
  if (!(minutes >= 1)) return null;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const age = days > 0 ? `${days} ${days === 1 ? 'day' : 'days'}` : hours > 0 ? `${hours} h` : `${minutes} min`;
  return `Checked over ${age} ago · out of date`;
};

const ExpiredBadge = ({ checkedAt }: { checkedAt: number | undefined }): ReactElement => {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), AGO_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return <AiBadge icon='history'>{(checkedAt !== undefined && checkedAgoText(now - checkedAt)) || 'Expired'}</AiBadge>;
};

export const AiLead = ({ title, text }: { title: string; text?: string }): ReactElement => (
  <LeadBox>
    <b>{title}</b>
    {text && <p>{text}</p>}
  </LeadBox>
);

export const AiToRow = ({ address, recipient, full = false }: {
  address: string;
  recipient: RecipientCheck | undefined;
  /** Shows the address in full even when it is a known one. */
  full?: boolean;
}): ReactElement => {
  // Only an address sent to before, and unlike any other one, may be shortened.
  if (full || !recipient || recipient.sentCount === 0 || recipient.sharesEdges) {
    return <AiLongRow name='To' tag={sentText(recipient)} value={address} />;
  }
  return (
    <AiValueRow
      name='To'
      tag={sentText(recipient)}
      value={(
        <>
          <AiNameOfAddress address={address} />
          {' '}
          {shortenAddress(address)}
        </>
      )}
    />
  );
};

export const AiResult = ({ title, text }: { title: string; text?: string }): ReactElement => (
  <LeadBox className='result'>
    <b>{title}</b>
    {text && <p>{text}</p>}
  </LeadBox>
);

export const AiSection = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 10px;
`;

const OtherSection = styled.section`
  ${mixins.flex({ align: 'stretch' })};
  gap: 6px;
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

const badgeStyle = css<{ $tone: Tone }>`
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
    color: ${getTheme('neutral', '_3')};
  }

  svg:first-child {
    color: ${({ $tone, theme }): string =>
      ({ good: theme.green._5, bad: theme.red._4, warn: theme.red._8, none: theme.neutral._3 })[$tone]};
  }
`;

const BadgeBox = styled.p<{ $tone: Tone }>`
  ${badgeStyle};
`;

const BadgeButton = styled.button<{ $tone: Tone }>`
  ${badgeStyle};
  white-space: nowrap;
  cursor: pointer;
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
