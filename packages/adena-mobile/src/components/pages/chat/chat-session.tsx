import React, { ReactElement } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import { AiRealmCallExecution, AiSessionProposal } from '../../../domain/ai';
import { makeStyles, radius, spacing } from '../../../theme';
import { Button, Chip, Text } from '../../atoms';
import { BottomSheet, InlineAlert, KeyValueRow } from '../../molecules';

interface SessionSummary {
  address: string;
  expiresAt: number;
  state: 'issuing' | 'active' | 'revoking';
}

export interface ChatSessionEntry {
  proposal: AiSessionProposal;
  state: 'pending' | 'rejected' | 'confirmed' | 'submitted' | 'failed' | 'canceled';
  message?: string;
  hash?: string;
}

export interface ChatSessionProps {
  entries: ReadonlyMap<string, ChatSessionEntry[]>;
  allowSession: boolean;
  mode?: AiRealmCallExecution;
  onSelectMode: (mode: AiRealmCallExecution) => void;
  session?: SessionSummary;
  now: number;
  busy: boolean;
  onRevoke: () => void;
  onRefresh: () => void;
  onReview: (id: string) => void;
  onReject: (id: string) => void;
  onCheckResult: (id: string) => void;
  review?: {
    proposal: AiSessionProposal;
    network: string;
    phase: 'preparing' | 'ready' | 'confirming';
    fee?: string;
    storageDeposit?: string;
    remaining?: string;
    error?: string;
    onClose: () => void;
    onConfirm: () => void;
  };
}

const useStyles = makeStyles(colors => ({
  controls: { gap: spacing.space4, paddingVertical: spacing.space8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.space8 },
  card: { gap: spacing.space8, padding: spacing.space12, borderRadius: radius.surface, backgroundColor: colors.background.surface },
  attachments: { gap: spacing.space8 },
  actions: { flexDirection: 'row', gap: spacing.space8 },
  action: { flex: 1 },
  details: { flexGrow: 0 },
  detailRows: { gap: spacing.space12 },
}));

const kindTitle: Record<AiSessionProposal['kind'], string> = {
  session_create: 'Create session account',
  session_call: 'Call realm with session',
  realm_call: 'Call realm with wallet',
};

const kindConfirm: Record<AiSessionProposal['kind'], string> = {
  session_create: 'Approve session',
  session_call: 'Approve call with session',
  realm_call: 'Approve call with wallet',
};

const outcomeLabel: Record<Exclude<ChatSessionEntry['state'], 'pending'>, string> = {
  rejected: 'Rejected',
  confirmed: 'Confirmed',
  submitted: 'Submitted — not yet confirmed',
  failed: 'Failed',
  canceled: 'Canceled',
};

const expiresUtc = (expiresAt: number): string => new Date(expiresAt).toISOString();
const ugnot = (amount: string): string => `${amount} ugnot`;

export const ChatSessionControls = ({ allowSession, mode, onSelectMode, session, now, busy, onRevoke, onRefresh }: ChatSessionProps): ReactElement => {
  const styles = useStyles();
  const canCall = session?.state === 'active' && session.expiresAt > now;

  return (
    <View style={styles.controls}>
      <Text variant='meta' color='secondary'>Signer for realm calls (optional)</Text>
      <View style={styles.chips}>
        <Chip label='Wallet' selected={mode === 'wallet'} onPress={() => onSelectMode('wallet')} />
        {allowSession && <Chip label='Session' selected={mode === 'session'} onPress={() => onSelectMode('session')} />}
      </View>
      {mode === 'session' && !canCall && <Text variant='meta' color='secondary'>Session calls require an active session. Chat will not switch to wallet signing.</Text>}
      {session && (
        <View style={styles.card} testID='chat-session-status'>
          <Text variant='row'>{session.state === 'issuing' ? 'Session creation pending' : session.state === 'revoking' ? 'Session revocation pending' : canCall ? 'Active session' : 'Session expired'}</Text>
          <KeyValueRow label='Session address' value={session.address} multiline />
          <KeyValueRow label='Session expires (UTC)' value={expiresUtc(session.expiresAt)} />
          {session.state === 'active'
            ? <Button label='Revoke session' tone='destructiveOutline' size='compact' disabled={busy} onPress={onRevoke} />
            : <Button label='Check session status' tone='secondary' size='compact' disabled={busy} onPress={onRefresh} />}
        </View>
      )}
    </View>
  );
};

export const ChatSessionCards = ({ entries, now, busy, onReview, onReject, onCheckResult }: Pick<ChatSessionProps, 'now' | 'busy' | 'onReview' | 'onReject' | 'onCheckResult'> & {
  entries: ChatSessionEntry[];
}): ReactElement => {
  const styles = useStyles();

  return (
    <View style={styles.attachments}>
      {entries.map(({ proposal, state, message, hash }) => (
        <View key={proposal.id} style={styles.card} testID={`chat-session-proposal-${proposal.id}`}>
          <Text variant='row'>{kindTitle[proposal.kind]}</Text>
          {proposal.kind === 'session_create'
            ? proposal.realms.map((realm, index) => <KeyValueRow key={realm} label={`Allowed realm ${index + 1}`} value={realm} multiline />)
            : <KeyValueRow label='Realm' value={proposal.realm} multiline />}
          <KeyValueRow label='Proposal expires (UTC)' value={expiresUtc(proposal.expiresAt)} />
          {state === 'pending'
            ? proposal.expiresAt <= now
              ? <Text variant='meta' color='secondary'>Proposal expired</Text>
              : (
                  <View style={styles.actions}>
                    <Button label='Review' size='compact' style={styles.action} disabled={busy} onPress={() => onReview(proposal.id)} testID={`chat-session-review-${proposal.id}`} />
                    <Button label='Reject' tone='tertiary' size='compact' style={styles.action} disabled={busy} onPress={() => onReject(proposal.id)} testID={`chat-session-reject-${proposal.id}`} />
                  </View>
                )
            : <Text variant='meta' color='secondary'>{outcomeLabel[state]}</Text>}
          {message && <Text variant='meta' color='secondary'>{message}</Text>}
          {hash && <KeyValueRow label='Transaction hash' value={hash} multiline />}
          {state === 'submitted' && <Button label='Check confirmation' tone='secondary' size='compact' disabled={busy} onPress={() => onCheckResult(proposal.id)} />}
        </View>
      ))}
    </View>
  );
};

export const ChatSessionReview = ({ review, session, now }: Pick<ChatSessionProps, 'session' | 'now'> & { review: NonNullable<ChatSessionProps['review']> }): ReactElement => {
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const { proposal, phase, fee, storageDeposit, remaining, error } = review;
  const expired = proposal.expiresAt <= now;
  const sessionUnavailable = proposal.kind === 'session_call' && (session?.state !== 'active' || session.expiresAt <= now);

  return (
    <BottomSheet visible title={kindTitle[proposal.kind]} onClose={review.onClose} dismissible={phase !== 'confirming'}>
      <ScrollView style={[styles.details, { maxHeight: height * 0.55 }]} contentContainerStyle={styles.detailRows} nestedScrollEnabled testID='chat-session-review-details'>
        <KeyValueRow label='Network' value={review.network} />
        <KeyValueRow label='Master wallet' value={proposal.masterAddress} multiline />
        <KeyValueRow label='Proposal expires (UTC)' value={expiresUtc(proposal.expiresAt)} />
        {proposal.kind === 'session_create'
          ? (
              <>
                {proposal.realms.map((realm, index) => <KeyValueRow key={realm} label={`Allowed realm ${index + 1}`} value={realm} multiline />)}
                <KeyValueRow label='Lifetime spend cap' value={ugnot(proposal.spendLimit)} />
                <KeyValueRow label='Session lifetime' value={`${proposal.lifetimeSeconds / 60} min`} />
                <InlineAlert tone='warning' title='Realm access includes sub-realms' description='The session key stays on this device. Adena requires your review and device biometrics for each session call.' />
              </>
            )
          : (
              <>
                {proposal.kind === 'session_call' && session && (
                  <>
                    <KeyValueRow label='Session address' value={session.address} multiline />
                    <KeyValueRow label='Session expires (UTC)' value={expiresUtc(session.expiresAt)} />
                  </>
                )}
                <KeyValueRow label='Realm' value={proposal.realm} multiline />
                <KeyValueRow label='Function' value={proposal.func} multiline />
                {proposal.args.length === 0 && <KeyValueRow label='Arguments' value='None' />}
                {proposal.args.map(({ name, type, value }) => (
                  <KeyValueRow key={name} label={`${name} (${type})`} value={type === 'string' ? JSON.stringify(value) : value} multiline />
                ))}
                <InlineAlert tone='warning' title='Unreviewed realm code' description='This call runs code that Adena has not reviewed. Only continue if you trust the realm and understand what the call does.' />
                <InlineAlert tone='warning' title='Raw integer values' description='Integers are passed exactly as shown. No token decimal conversion is applied.' />
              </>
            )}
        {fee && <KeyValueRow label='Network fee' value={fee} />}
        {storageDeposit !== undefined && <KeyValueRow label='Storage deposit cap' value={ugnot(storageDeposit)} />}
        {remaining !== undefined && <KeyValueRow label='Remaining session budget' value={ugnot(remaining)} />}
        {phase === 'preparing' && <Text variant='meta' color='secondary'>Checking network fee…</Text>}
        {expired && <InlineAlert tone='warning' title='Proposal expired' />}
        {fee && sessionUnavailable && <InlineAlert tone='warning' title='The session is no longer available' />}
        {error && <InlineAlert tone='error' title='Unable to continue' description={error} />}
      </ScrollView>
      <Button
        label={kindConfirm[proposal.kind]}
        loading={phase === 'confirming'}
        loadingLabel='Confirming…'
        disabled={!fee || expired || sessionUnavailable}
        onPress={review.onConfirm}
        testID='chat-session-confirm'
      />
    </BottomSheet>
  );
};
