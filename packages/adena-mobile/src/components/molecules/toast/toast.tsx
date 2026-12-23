import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { StatusTone, ThemeColors, useThemeColors } from '../../../theme';
import { Icon, IconButton, IconName, Text, TextColor } from '../../atoms';
import { useStyles } from './toast.styles';

const tones = (colors: ThemeColors): Record<StatusTone, { icon: IconName; color: string; text: TextColor }> => ({
  neutral: { icon: 'info', color: colors.icon.secondary, text: 'primary' },
  info: { icon: 'info', color: colors.icon.primary, text: 'primary' },
  success: { icon: 'check', color: colors.status.success, text: 'success' },
  warning: { icon: 'info', color: colors.status.warning, text: 'warning' },
  error: { icon: 'close', color: colors.status.error, text: 'error' },
});

export interface ToastProps {
  message: string;
  tone?: StatusTone;
  // 'banner': the top completion banner with a primary icon and body text.
  variant?: 'toast' | 'banner';
  onDismiss?: () => void;
}

export const Toast = ({ message, tone = 'info', variant = 'toast', onDismiss }: ToastProps): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const style = tones(colors)[tone];
  const banner = variant === 'banner';

  return (
    <View accessibilityRole='alert' accessibilityLiveRegion='polite' style={[styles.toast, banner && styles.banner]}>
      <Icon name={style.icon} size={banner ? 24 : 20} color={banner ? colors.icon.primary : style.color} />
      <Text variant={banner ? 'body' : 'meta'} color={style.text} style={styles.message}>{message}</Text>
      {onDismiss && <IconButton icon='close' accessibilityLabel='Dismiss' size={36} onPress={onDismiss} />}
    </View>
  );
};
