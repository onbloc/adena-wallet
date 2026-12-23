import React, { ReactElement } from 'react';

const PATHS = {
  sparkle: 'M8 1.5C8.5 6 10 7.5 14.5 8C10 8.5 8.5 10 8 14.5C7.5 10 6 8.5 1.5 8C6 7.5 7.5 6 8 1.5Z',
  wallet: 'M2 4.5H13V13H2V4.5ZM2 4.5L11 2.5V4.5M10 8.75H13',
  history: 'M2.5 8A5.5 5.5 0 1 0 4.2 4M2.5 2.5V5H5M8 5V8L10 9.5',
  arrowUp: 'M8 13V3M4 7L8 3L12 7',
  stop: 'M5 5H11V11H5Z',
  plus: 'M8 3V13M3 8H13',
  back: 'M10 3L5 8L10 13',
  right: 'M6 3L11 8L6 13',
  down: 'M3 6L8 11L13 6',
  up: 'M3 10L8 5L13 10',
  expand: 'M9.5 2.5H13.5V6.5M13.5 2.5L9.5 6.5M6.5 13.5H2.5V9.5M2.5 13.5L6.5 9.5',
  trash: 'M3 4.5H13M6 4.5V3H10V4.5M4.5 4.5L5 13H11L11.5 4.5',
  send: 'M14 2L7 9M14 2L9.5 14L7 9L2 6.5L14 2Z',
  swap: 'M2.5 5.5H13M10.5 3L13 5.5L10.5 8M13.5 10.5H3M5.5 8L3 10.5L5.5 13',
  chart: 'M2 11L6 7L9 9.5L14 4M10.5 4H14V7.5',
  deposit: 'M12.5 3.5L4 12M4 6V12H10',
  chat: 'M2.5 3H13.5V11H7L4 13.5V11H2.5V3Z',
} as const;

export type AiIconName = keyof typeof PATHS;

const FILLED: readonly AiIconName[] = ['sparkle', 'stop'];

export const AiIcon = ({ name, size = 16 }: { name: AiIconName; size?: number }): ReactElement => {
  const filled = FILLED.includes(name);
  return (
    <svg width={size} height={size} viewBox='0 0 16 16' fill='none' aria-hidden>
      <path
        d={PATHS[name]}
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );
};
