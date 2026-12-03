export const HapticKind = {
  // Light tap for key presses and primary actions.
  IMPACT: 'impact',
  // Discrete change such as a tab, switch or keypad key.
  SELECTION: 'selection',
  SUCCESS: 'success',
  // A rejected action, e.g. a wrong password or an error toast.
  ERROR: 'error',
} as const;

export type HapticKind = (typeof HapticKind)[keyof typeof HapticKind];
