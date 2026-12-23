import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// True while VoiceOver / TalkBack is running.
export const useScreenReaderEnabled = (): boolean => {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let mounted = true;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', setEnabled);

    Promise.resolve(AccessibilityInfo.isScreenReaderEnabled())
      .then(value => mounted && setEnabled(Boolean(value)))
      .catch(() => undefined);

    return (): void => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  return enabled;
};
