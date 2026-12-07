import type { DOMAttributes, KeyboardEvent, MouseEvent } from 'react';
import { useState } from 'react';

export function useCapsLock(): {
  capsLockOn: boolean;
  capsLockHandlers: Pick<
    DOMAttributes<HTMLInputElement>,
    'onKeyDownCapture' | 'onKeyUp' | 'onMouseDown' | 'onBlur'
  >;
} {
  const [capsLockOn, setCapsLockOn] = useState(false);

  const updateCapsLock = (event: KeyboardEvent<HTMLInputElement> | MouseEvent<HTMLInputElement>): void => {
    setCapsLockOn(event.getModifierState('CapsLock'));
  };

  return {
    capsLockOn,
    capsLockHandlers: {
      onKeyDownCapture: updateCapsLock,
      onKeyUp: updateCapsLock,
      onMouseDown: updateCapsLock,
      onBlur: ({ relatedTarget }): void => {
        if (relatedTarget instanceof HTMLInputElement && relatedTarget.type === 'password') return;
        setCapsLockOn(false);
      },
    },
  };
}
