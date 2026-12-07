import type { DOMAttributes, KeyboardEvent } from 'react';
import { useState } from 'react';

export function useCapsLock(): {
  capsLockOn: boolean;
  capsLockHandlers: Pick<DOMAttributes<HTMLInputElement>, 'onKeyDownCapture' | 'onKeyUp' | 'onBlur'>;
} {
  const [capsLockOn, setCapsLockOn] = useState(false);

  const updateCapsLock = (event: KeyboardEvent<HTMLInputElement>): void => {
    setCapsLockOn(event.getModifierState('CapsLock'));
  };

  return {
    capsLockOn,
    capsLockHandlers: {
      onKeyDownCapture: updateCapsLock,
      onKeyUp: updateCapsLock,
      onBlur: (): void => setCapsLockOn(false),
    },
  };
}
