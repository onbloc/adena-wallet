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
  Alert.alert('Sign in to Chat', 'Sign a message to verify you own this wallet address and use AI Chat. No transaction is sent.', [
    { text: 'Cancel', style: 'cancel', onPress: cancel },
    { text: 'Sign in', onPress: (): void => finish(true) },
  ], { cancelable: true, onDismiss: cancel });
});
