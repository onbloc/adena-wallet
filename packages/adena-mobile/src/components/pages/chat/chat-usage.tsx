import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';
import { Button, Text } from '../../atoms';

export type ChatUsageView
  = | { state: 'signed-out' | 'loading' | 'unavailable' | 'unlimited' }
    | { state: 'limited'; used: number; limit: number; remaining: number; resetsAt: number };

const useStyles = makeStyles(colors => ({
  card: { gap: spacing.space8, padding: spacing.space12, marginBottom: spacing.space8, borderRadius: radius.surface, backgroundColor: colors.background.surface },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.space8 },
  track: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: colors.action.secondary },
  fill: { height: '100%', backgroundColor: colors.action.primary },
}));

const statusText = {
  'signed-out': 'Sign in to see usage',
  loading: 'Loading usage…',
  unavailable: 'Usage unavailable',
  unlimited: 'Unlimited daily usage',
};

export const ChatUsage = ({ usage, onAction }: { usage: ChatUsageView; onAction?: () => void }): ReactElement => {
  const styles = useStyles();

  if (usage.state !== 'limited') {
    const actionLabel = usage.state === 'signed-out' ? statusText['signed-out'] : 'Retry';
    const action = onAction && (usage.state === 'signed-out' || usage.state === 'unavailable')
      ? <Button label={actionLabel} onPress={onAction} tone='secondary' size='compact' fullWidth={false} testID='chat-usage-action' />
      : null;

    return (
      <View style={styles.card} testID='chat-usage'>
        <View style={styles.row}>
          {!(usage.state === 'signed-out' && action) && (
            <Text variant='meta' color='secondary' accessibilityLiveRegion='polite'>{statusText[usage.state]}</Text>
          )}
          {action}
        </View>
      </View>
    );
  }

  const { used, limit, remaining, resetsAt } = usage;
  const percent = limit > 0 ? 100 * Math.min(1, Math.max(0, used / limit)) : 0;
  const countLabel = `${used} of ${limit} runs used`;
  const resetTime = new Date(resetsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <View style={styles.card} testID='chat-usage'>
      <View style={styles.row}>
        <Text variant='meta'>Daily usage</Text>
        <Text variant='meta'>{countLabel}</Text>
      </View>
      <View accessible accessibilityRole='progressbar' accessibilityLabel='Daily usage' accessibilityValue={{ min: 0, max: 100, now: Math.round(percent), text: countLabel }} style={styles.track} testID='chat-usage-progress'>
        <View style={[styles.fill, { width: `${percent}%` }]} />
      </View>
      <Text variant='meta' color='secondary'>
        {remaining}
        {' '}
        left · Resets
        {' '}
        {resetTime}
      </Text>
    </View>
  );
};
