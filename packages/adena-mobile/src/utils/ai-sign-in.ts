import { Alert } from 'react-native';

// React Native may lack Promise.withResolvers.
export const approveAiSignIn = (signal: AbortSignal, isCurrent = (): boolean => true): Promise<boolean> => new Promise((resolve) => {
  if (signal.aborted || !isCurrent()) {
    resolve(false);
    return;
  }

  const finish = (approved: boolean): void => {
    signal.removeEventListener('abort', cancel);
    resolve(approved && !signal.aborted && isCurrent());
  };
  const cancel = (): void => finish(false);

  signal.addEventListener('abort', cancel, { once: true });
  Alert.alert('Sign in to Chat', 'Prove you own this wallet to use Chat. This only signs a login message and does not submit a transaction.', [
    { text: 'Cancel', style: 'cancel', onPress: cancel },
    { text: 'Sign in', onPress: (): void => finish(true) },
  ], { cancelable: true, onDismiss: cancel });
});
