import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { makeStyles, radius, spacing } from '../../../theme';
import { Button, Text } from '../../atoms';
import { useStyles as useChatStyles } from './chat.styles';

export type ChatUsageView
  = | { state: 'signed-out' | 'loading' | 'unavailable' | 'unlimited' }
    | { state: 'limited'; used: number; limit: number; remaining: number; resetsAt: number };

const useStyles = makeStyles(colors => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: spacing.space8, rowGap: spacing.space4 },
  wrap: { flexShrink: 1 },
  track: { height: 6, borderRadius: radius.circle, overflow: 'hidden', backgroundColor: colors.border.subtle },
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
  const chatStyles = useChatStyles();

  if (usage.state !== 'limited') {
    const signedOut = usage.state === 'signed-out';
    const actionLabel = signedOut ? statusText['signed-out'] : 'Retry';
    const canAct = onAction && (signedOut || usage.state === 'unavailable');

    return (
      <View style={chatStyles.settingsCard} testID='chat-usage'>
        <View style={chatStyles.settingsHeading}>
          <Text variant='section' accessibilityRole='header'>Daily usage</Text>
          {!(signedOut && canAct) && <Text variant='meta' color='secondary' accessibilityLiveRegion='polite'>{statusText[usage.state]}</Text>}
          {signedOut && <Text variant='meta' color='secondary'>Sign in with your wallet to check its daily run limit. This does not submit a transaction.</Text>}
        </View>
        {canAct && <Button label={actionLabel} onPress={onAction} tone='secondary' size='compact' testID='chat-usage-action' />}
      </View>
    );
  }

  const { used, limit, remaining, resetsAt } = usage;
  const percent = limit > 0 ? 100 * Math.min(1, Math.max(0, used / limit)) : 0;
  const countLabel = `${used} of ${limit} runs used`;
  const resetTime = new Date(resetsAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <View style={chatStyles.settingsCard} testID='chat-usage'>
      <View style={styles.row}>
        <Text variant='section' accessibilityRole='header' style={styles.wrap}>Daily usage</Text>
        <Text variant='row' tabular style={styles.wrap}>{countLabel}</Text>
      </View>
      <View accessible accessibilityRole='progressbar' accessibilityLabel='Daily usage' accessibilityValue={{ min: 0, max: 100, now: Math.round(percent), text: countLabel }} style={styles.track} testID='chat-usage-progress'>
        <View style={[styles.fill, { width: `${percent}%` }]} />
      </View>
      <View style={styles.row}>
        <Text variant='meta' color={remaining > 0 ? 'primary' : 'warning'} tabular style={styles.wrap}>
          {remaining > 0 ? `${remaining} ${remaining === 1 ? 'run' : 'runs'} left` : 'No runs left'}
        </Text>
        <Text variant='meta' color='secondary' tabular style={styles.wrap}>{`Resets ${resetTime}`}</Text>
      </View>
    </View>
  );
};
