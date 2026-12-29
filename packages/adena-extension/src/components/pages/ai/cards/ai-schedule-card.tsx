import type { ScheduleCard, ScheduleDraft as Draft } from '@adena-wallet/ai-sdk';
import { AiSchedule, aiScheduleId, brokenLimit, isOver, totalUgnot } from '@common/ai/ai-schedule';
import { readSchedules } from '@common/ai/ai-schedule-store';
import {
  assetText,
  checkText,
  conditionText,
  durationText,
  failureText,
  intervalText,
  LIMIT_TEXT,
  NOT_STOPPED_TEXT,
  progressText,
  REMOVAL_UNCONFIRMED_TEXT,
  routeText,
} from '@common/ai/ai-schedule-text';
import { isAiAllowed } from '@common/ai/ai-settings';
import type { RecipientCheck } from '@common/ai/recipient-check';
import { withTimeout } from '@common/ai/request-ai-transaction';
import { PRICED_CHAIN_ID } from '@common/ai/schedule-price';
import { MAX_RATE_LOSS_PERCENT, readDecimals, SwapAction, tokenSymbol, WRAPPED_GNOT } from '@common/ai/schedule-swap';
import {
  AiScheduleQuote,
  approveSchedule,
  discardSchedule,
  hasSession,
  quoteRevoke,
  quoteSchedule,
  revokeSession,
} from '@common/ai/start-ai-schedule';
import { markThreadActed } from '@common/ai/thread-results';
import { formatCoins } from '@common/ai/transaction-text';
import { GNOT_TOKEN } from '@common/constants/token.constant';
import type { AiAccount } from '@common/provider/ai/ai-context';
import { useAi } from '@hooks/ai/use-ai';
import { useAiActivities } from '@hooks/ai/use-ai-activities';
import { useAiSchedules } from '@hooks/ai/use-ai-schedules';
import { useRecipientCheck } from '@hooks/ai/use-recipient-check';
import { ScheduleApproval, useScheduleApproval } from '@hooks/ai/use-schedule-approval';
import { ScheduleStop, useStopSchedule } from '@hooks/ai/use-stop-schedule';
import { useWalletContext } from '@hooks/use-context';
import { useCurrentAccount } from '@hooks/use-current-account';
import useLink from '@hooks/use-link';
import { useQuery } from '@tanstack/react-query';
import { isLedgerAccount } from 'adena-module';
import BigNumber from 'bignumber.js';
import React, { ReactElement, useEffect, useState } from 'react';

import { AiButton, AiButtonRow } from '../ai-button';
import { AiIcon } from '../ai-icons';
import {
  AiBadge,
  AiCheck,
  AiFactRow,
  AiFacts,
  AiLead,
  AiLongRow,
  AiMessages,
  AiNote,
  AiSection,
  AiWarning,
  expiryText,
  newRecipientTitle,
  useNow,
} from '../ai-proposal-card';
import { AiReviewPanel } from '../ai-transaction-review';
import { AiCardProps } from './card-context';

/** How long the review waits for the node after a removal. */
const REFRESH_TIMEOUT_MS = 10_000;
/** Well below the one above, so that it does not take the read of the permission with it. */
const SEQUENCE_TIMEOUT_MS = 3_000;

const gnot = (amount: string | bigint): string => formatCoins(`${amount}${GNOT_TOKEN.denom}`);

export const AiScheduleCard = ({ card }: AiCardProps<ScheduleCard>): ReactElement | null => {
  const { account } = useAi();
  const schedules = useAiSchedules();
  if (!account || schedules === undefined) return null;
  // Without the records it is not known whether this draft was used.
  if (schedules === null) return <AiNote role='alert'>The schedules of this device could not be read.</AiNote>;
  const schedule = schedules.find(({ id }) => id === aiScheduleId(account.identity, card.id));
  return <KnownSchedule card={card} account={account} schedule={schedule} />;
};

const KnownSchedule = ({ card, account, schedule }: {
  card: ScheduleCard;
  account: AiAccount;
  schedule: AiSchedule | undefined;
}): ReactElement => {
  // The card the open review was started from, which is what its quote is made of.
  const [reviewed, setReviewed] = useState(card);
  // Also above both views, as a late cancel stops it while the draft gives way to the schedule.
  const stopper = useStopSchedule();
  // Kept above both views: the record changes while the approval is still sent.
  const approval = useScheduleApproval({
    quote: (signing) => {
      setReviewed(card);
      return quoteSchedule(signing, card, account.identity);
    },
    approve: async (signing, quote, signal, onSending) => {
      const { threadId } = account.session.getSnapshot();
      const noteSent = (): void => {
        onSending();
        // Noted as it is sent: a refused approval did nothing, and this window can close after it.
        void markThreadActed(account.key, threadId);
      };
      await approveSchedule(signing, quote, signal, noteSent, stopper.stop);
    },
    discard: ({ schedule: unused }) => discardSchedule(unused),
  });
  return schedule && schedule.state !== 'preparing' && !approval.sending
    ? <StartedSchedule schedule={schedule} stopper={stopper} />
    : <ScheduleDraft card={approval.open ? reviewed : card} account={account} approval={approval} />;
};

const Warning = ({ children }: { children: string }): ReactElement => (
  <AiWarning role='alert'>
    <AiIcon name='warning' />
    {children}
  </AiWarning>
);

type TermsProps = Pick<Draft, 'trigger' | 'action' | 'intervalSeconds' | 'checks' | 'maxRuns'>;

const Terms = ({ terms, chainId, recipients }: {
  terms: TermsProps;
  chainId: string;
  recipients?: RecipientCheck[];
}): ReactElement => {
  const { trigger, action, intervalSeconds, checks, maxRuns } = terms;
  return (
    <>
      <AiFacts aria-label='When'>
        {trigger.kind === 'price'
          ? (
              <>
                {trigger.asset === 'gno-land'
                  ? <AiFactRow name='Condition' value={conditionText(trigger)} />
                  : <AiLongRow name='Condition' value={conditionText(trigger)} />}
                <AiFactRow name='Price from' value={`${trigger.provider}, mainnet`} />
                <AiFactRow name='Checked' value={`${intervalText(intervalSeconds)} for ${durationText(intervalSeconds * checks)}`} />
                <AiFactRow
                  name='Runs, at most'
                  value={maxRuns === 1 ? '1' : `${maxRuns}, one at each check while it is met`}
                />
              </>
            )
          : (
              <>
                <AiFactRow name='Repeats' value={intervalText(intervalSeconds)} />
                <AiFactRow name='Runs' value={`${maxRuns} over ${durationText(intervalSeconds * (maxRuns - 1))}`} />
              </>
            )}
      </AiFacts>
      {action.kind === 'swap'
        ? <SwapTerms action={action} chainId={chainId} />
        : <AiMessages request={action} recipients={recipients} />}
    </>
  );
};

const amountText = (amount: string, decimals: number | undefined, key: string): string =>
  decimals === undefined
    ? `${amount} base units`
    : `${BigNumber(amount).shiftedBy(-decimals).toFormat()} ${tokenSymbol(key)}`;

/** Undefined until the chain said it. */
const useDecimals = (key: string): number | undefined => {
  const { gnoProvider } = useWalletContext();
  return useQuery({
    queryKey: ['ai', 'schedule-decimals', key],
    queryFn: () => gnoProvider ? readDecimals(gnoProvider, key) : Promise.reject(new Error('No node')),
    enabled: !!gnoProvider,
  }).data;
};

const SwapTerms = ({ action, chainId }: { action: SwapAction; chainId: string }): ReactElement => {
  const decimals = useDecimals(action.inputToken);
  return (
    <AiFacts aria-label='Swap'>
      <AiFactRow
        name='Swap each run'
        value={action.amount === 'all'
          ? `All ${tokenSymbol(action.inputToken)} you hold then`
          : amountText(action.amount, decimals, action.inputToken)}
      />
      <AiLongRow name='From' value={action.inputToken} />
      <AiLongRow name='To' value={action.outputToken} />
      <AiFactRow name='Slippage' value={`${action.slippageBps / 100}%`} />
      <AiLongRow name='Route' value={routeText(action)} />
      <AiFactRow
        name='Never swaps below'
        value={chainId === PRICED_CHAIN_ID
          ? `${100 - MAX_RATE_LOSS_PERCENT}% of the market price`
          : 'Not checked on this network'}
      />
    </AiFacts>
  );
};

const SwapQuote = ({ action, quote: { schedule, swap } }: { action: SwapAction; quote: AiScheduleQuote }): ReactElement => {
  const inputDecimals = useDecimals(action.inputToken);
  const outputDecimals = useDecimals(action.outputToken);
  return (
    <>
      <AiFactRow
        name='Swapped in total, at most'
        value={amountText(schedule.tokenCap ?? '0', inputDecimals, action.inputToken)}
      />
      {swap && (
        <AiFactRow name='A run would give now' value={amountText(swap.output, outputDecimals, action.outputToken)} />
      )}
    </>
  );
};

/** What the approval allows, beyond what Adena does with it. */
const Permission = ({ action }: { action: Draft['action'] }): ReactElement | null => {
  if (action.kind === 'swap') {
    return (
      <AiNote>
        {`The key can only call the GnoSwap router. ${action.outputToken === WRAPPED_GNOT
          ? 'You get wugnot, which is GNOT wrapped 1:1. '
          : ''}The token leaves your account only through a swap, up to the total shown before you approve.`}
      </AiNote>
    );
  }
  const realms = [...new Set(action.messages.flatMap(({ type, value }) => type === '/vm.m_call' ? [value.pkg_path] : []))];
  if (realms.length === 0) return null;
  return (
    <Warning>
      {`On chain the key may call any function of ${realms.join(' and ')}. Adena signs only the calls above. The GNOT limit does not cover other tokens these calls move.`}
    </Warning>
  );
};

const Review = ({ approval: { quote, sending, sent, approve, cancel } }: { approval: ScheduleApproval }): ReactElement => {
  const { currentAccount } = useCurrentAccount();
  return (
    <AiReviewPanel
      fee={quote?.fee ?? null}
      loading={!quote}
      storageDeposit={quote?.storageDeposit ?? 0}
      storageRefund={0}
      error={null}
      sending={sending}
      sent={sent}
      usesDevice={currentAccount !== null && isLedgerAccount(currentAccount)}
      onApprove={approve}
      onCancel={cancel}
    />
  );
};

/** Drawn from the checked terms, never from what the AI wrote about them. */
const ScheduleDraft = ({ card, account: { identity }, approval }: {
  card: ScheduleCard;
  account: AiAccount;
  approval: ScheduleApproval;
}): ReactElement => {
  const checkRecipients = useRecipientCheck(useAiActivities(identity));
  const [checked, setChecked] = useState(false);
  const { open, quote, sending, error, start, expire } = approval;
  // Once quoted, the review ends at the deadline that the background and the signing go by.
  const deadline = quote?.schedule.approveBy ?? card.expiresAt;
  const now = useNow(deadline);
  // What is signed once quoted.
  const terms = quote?.schedule ?? card;
  const chainId = quote?.schedule.chainId ?? identity.chainId;
  const { trigger, action } = terms;

  const expired = now >= card.expiresAt && !sending;
  const limit = brokenLimit(terms);
  // A review that expired cannot be approved, so what was quoted for it is dropped.
  const isStale = open && !sending && now >= deadline;
  useEffect(() => {
    if (isStale) expire('The review expired. Nothing was started. Review it again to sign.');
  }, [isStale]);
  if (expired || limit) {
    return (
      <AiSection aria-label='Proposed schedule'>
        <AiBadge icon='history'>{expired ? 'Expired' : 'Not possible'}</AiBadge>
        <AiLead
          title={expired ? 'This schedule is out of date.' : 'Adena cannot run this schedule.'}
          text={expired || !limit ? 'Nothing was started. Ask the AI for a new one.' : LIMIT_TEXT[limit]}
        />
        <Terms terms={terms} chainId={chainId} />
      </AiSection>
    );
  }

  const recipients = checkRecipients({
    owner: identity.owner,
    messages: action.kind === 'messages' ? action.messages : [],
  });
  const isBatch = action.kind === 'messages' && action.messages.length > 1;
  const newRecipients = recipients?.filter(({ sentCount }) => sentCount === 0) ?? [];
  const isNew = newRecipients.length > 0;
  return (
    <AiSection aria-label='Proposed schedule'>
      {isNew && <AiBadge icon='warning' tone='warn'>New address</AiBadge>}
      <AiLead
        title={isNew
          ? newRecipientTitle(newRecipients)
          : trigger.kind === 'price' ? `When ${assetText(trigger.asset)} reaches a price` : 'Repeated transaction'}
        text={isNew ? 'Check every character.' : 'You approve it once. Adena then runs it by itself.'}
      />
      {newRecipients.some(({ lookAlike }) => lookAlike) && (
        <Warning>It starts and ends like an address from a previous transaction, but it is a different one.</Warning>
      )}
      <Terms terms={terms} chainId={chainId} recipients={recipients} />
      {quote && (
        <AiFacts aria-label='Limits'>
          {action.kind === 'swap' && <SwapQuote action={action} quote={quote} />}
          <AiFactRow name='Network fee per run' value={gnot(String(quote.schedule.gasFee))} />
          {quote.schedule.maxDeposit > 0 && (
            <AiFactRow name={`Storage deposit per ${isBatch ? 'command' : 'run'}, at most`} value={gnot(String(quote.schedule.maxDeposit))} />
          )}
          <AiFactRow name='GNOT for all runs, at most' value={gnot(totalUgnot(quote.schedule))} />
          {quote.removed > 0 && <AiFactRow name='Old permissions removed' value={String(quote.removed)} />}
        </AiFacts>
      )}
      <Permission action={action} />
      <Warning>
        After you approve, Adena signs every run without asking again, using a key made only for this schedule.
      </Warning>
      <AiNote>
        {trigger.kind === 'price'
          ? 'The price is checked only while Adena is unlocked and this browser is open. Adena locks itself when you do not use it, and a price reached meanwhile is missed. If the condition is met already, it runs right away.'
          : 'It runs only while Adena is unlocked and this browser is open. Adena locks itself when you do not use it, and runs missed meanwhile are skipped.'}
        {' You can stop it at any time.'}
      </AiNote>
      {!open && <AiNote>{expiryText(card.expiresAt - now)}</AiNote>}
      {error && <Warning>{error}</Warning>}
      {isNew && (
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
        ? <Review approval={approval} />
        : (
            <AiButtonRow>
              <AiButton $primary $fill disabled={recipients === undefined || (isNew && !checked)} onClick={start}>
                {recipients === undefined ? 'Checking the address...' : 'Review and sign'}
              </AiButton>
            </AiButtonRow>
          )}
    </AiSection>
  );
};

const startedText = (schedule: AiSchedule): string => {
  if (schedule.state === 'failed') return failureText(schedule);
  if (schedule.pending && isOver(schedule)) return 'The last run was already on its way. Adena is looking for its result.';
  // Only an approval that was never sent costs nothing.
  if (schedule.state === 'stopped' && schedule.createCost === 0) return 'Nothing was started. Ask the AI for a new one.';
  if (schedule.unconfirmed) return 'The result of its last run was not found. It may have been made, so check it first.';
  if (schedule.state === 'done' && schedule.trigger.kind === 'price' && schedule.completed === 0) {
    return 'Its condition was not met while Adena was unlocked. Its key was deleted.';
  }
  if (isOver(schedule)) return 'Its key was deleted, so nothing more is run.';
  if (schedule.trigger.kind === 'interval') return 'Missed runs are skipped.';
  return checkText(schedule) ?? 'Adena is waiting for its condition.';
};

const StartedSchedule = ({ schedule, stopper: { stopping, failed, stop } }: {
  schedule: AiSchedule;
  stopper: ScheduleStop;
}): ReactElement => {
  const { openScannerLink } = useLink();
  const { state, lastHash } = schedule;
  const over = isOver(schedule);
  return (
    <AiSection aria-label='Schedule'>
      {state === 'starting' && <AiBadge icon='history'>Waiting for the permission on chain</AiBadge>}
      {state === 'active' && <AiBadge icon='shield' tone='good'>Running while Adena is unlocked</AiBadge>}
      {state === 'done' && <AiBadge icon='shield' tone='good'>Finished</AiBadge>}
      {state === 'stopped' && <AiBadge icon='close'>Stopped</AiBadge>}
      {state === 'failed' && <AiBadge icon='warning' tone='warn'>Stopped by Adena</AiBadge>}
      <AiLead title={progressText(schedule)} text={startedText(schedule)} />
      <Terms terms={schedule} chainId={schedule.chainId} />
      {failed && !over && <Warning>{NOT_STOPPED_TEXT}</Warning>}
      <AiButtonRow>
        {!over && (
          <AiButton $fill $height={38} disabled={stopping} onClick={(): void => void stop(schedule)}>
            {stopping ? 'Stopping...' : 'Stop'}
          </AiButton>
        )}
        {lastHash && (
          <AiButton
            $fill
            $height={38}
            onClick={(): void => openScannerLink('/transactions/details', { txhash: lastHash })}
          >
            Last run on GnoScan ↗
          </AiButton>
        )}
      </AiButtonRow>
      {over && <LeftoverPermission schedule={schedule} />}
    </AiSection>
  );
};

/** The key is gone already; this frees the place its session takes on the account. */
const LeftoverPermission = ({ schedule }: { schedule: AiSchedule }): ReactElement | null => {
  const { gnoProvider } = useWalletContext();
  const { data, dataUpdatedAt, refetch } = useQuery({
    queryKey: ['ai', 'schedule-session', schedule.id],
    queryFn: async () => {
      if (!gnoProvider) return { present: false, sequence: 0 };
      // Read here: what is drawn may be older than the removal this has to settle.
      const isOpen = Boolean((await readSchedules()).find(item => item.id === schedule.id)?.openRemovals?.length);
      // The sequence first: a removal that lands between the reads must not look like a failed one.
      const sequence = !isOpen
        ? 0
        : await withTimeout(gnoProvider.getAccountSequence(schedule.owner), SEQUENCE_TIMEOUT_MS).catch(() => 0);
      return { present: await hasSession(gnoProvider, schedule), sequence };
    },
    enabled: !!gnoProvider,
    staleTime: 0,
  });
  // When the read after a removal failed. Only a newer read settles what happened.
  const [unreadSince, setUnreadSince] = useState(0);
  // Only the account passing its sequence settles a removal without an answer. A lookup that
  // fails, or an error of the node that reads as no session, does not.
  const isRemovalOpen = (schedule.openRemovals ?? []).some(({ sequence }) => (data?.sequence ?? 0) <= sequence);
  const unconfirmed = dataUpdatedAt <= unreadSince || isRemovalOpen;
  const approval = useScheduleApproval({
    quote: signing => quoteRevoke(signing, schedule),
    approve: async (signing, quote, signal, onSending, leaving) => {
      await revokeSession(signing, quote, signal, onSending, leaving);
      const read = await withTimeout(refetch(), REFRESH_TIMEOUT_MS).catch(() => null);
      if (!read || read.isError) setUnreadSince(Date.now());
    },
    // Turning the AI off takes this card away, and must not keep the permission on chain.
    goesOnWithoutView: async () => !(await isAiAllowed(schedule.owner)),
  });
  if (!data?.present && !isRemovalOpen) return null;
  return (
    <>
      {!unconfirmed && (
        <AiNote>
          {schedule.action.kind === 'swap'
            ? 'Its permission and what GnoSwap may still spend of your token are'
            : 'Its permission is'}
          {' still on chain. Adena deleted the key for it, and your next schedule removes it. You can also remove it now for a network fee.'}
        </AiNote>
      )}
      {approval.error && <Warning>{approval.error}</Warning>}
      {unconfirmed && !approval.sending && <Warning>{REMOVAL_UNCONFIRMED_TEXT}</Warning>}
      {approval.quote?.keepsAllowance && (
        <Warning>
          The token refuses to change what GnoSwap may still spend, so only the permission is removed. That allowance
          stays, and Adena does not show it again.
        </Warning>
      )}
      {approval.open && <Review approval={approval} />}
      {/* Only for a permission that was found: there is nothing else to remove. */}
      {!approval.open && data?.present && (
        <AiButtonRow><AiButton $height={38} onClick={approval.start}>Remove permission</AiButton></AiButtonRow>
      )}
    </>
  );
};
