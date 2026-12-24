import React, { ReactElement } from 'react';

const PATHS = {
  sparkle: 'M12 3l1.9 5.6a2 2 0 0 0 1.3 1.3L21 12l-5.8 2.1a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.6a2 2 0 0 0-1.3-1.3L3 12l5.8-2.1a2 2 0 0 0 1.3-1.3L12 3z',
  wallet: 'M4 7a2 2 0 0 1 2-2h11a1 1 0 0 1 1 1v2M4 7v10a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6a2 2 0 0 1-2-1zM16 13.5h.01',
  history: 'M4 12a8 8 0 1 0 2.5-5.8M4 5v4h4M12 8v4.5l3 1.8',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  arrowDown: 'M12 5v14M6 13l6 6 6-6',
  stop: 'M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  external: 'M8 6h10v10M18 6L6 18',
  blocked: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9 9l6 6M15 9l-6 6',
  trash: 'M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13',
  send: 'M4 5l16 7-16 7 3-7-3-7zM7 12h8',
  swap: 'M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3',
  chart: 'M4 17l5-5 4 3 7-8M15 7h5v5',
  deposit: 'M12 5v14M6 13l6 6 6-6',
  chat: 'M4 5h16v11h-9l-4 4v-4H4z',
  copy: 'M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3zM9 12l2 2 4-4',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  cart: 'M3 4h2l2.4 11h10.2L20 7H6M9 19.5h.01M16 19.5h.01',
  app: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.2M12 16.5h.01',
  warning: 'M12 4l9 16H3l9-16zM12 10v4M12 17h.01',
} as const;

export type AiIconName = keyof typeof PATHS;

const SUGGESTION_ICONS: ReadonlyMap<string, AiIconName> = new Map([
  ...(['send', 'swap', 'deposit', 'cart', 'app', 'chart', 'sparkle', 'history', 'wallet', 'help'] as const)
    .map(name => [name, name] as const),
  ['trend', 'chart'] as const,
]);

/** The icon of a suggestion card; the service may name one this build does not have. */
export const suggestionIcon = (name: string): AiIconName => SUGGESTION_ICONS.get(name) ?? 'sparkle';

const FILLED: readonly AiIconName[] = ['sparkle', 'stop'];

export const AiIcon = ({ name, size = 16 }: { name: AiIconName; size?: number }): ReactElement => {
  const filled = FILLED.includes(name);
  return (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' aria-hidden>
      <path
        d={PATHS[name]}
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth='1.9'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  );
};
