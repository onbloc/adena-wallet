import { create } from 'zustand';

import { StatusTone } from '../theme/colors';

// Every toast is a top banner; 'bottom' is kept for a toast that must sit above the tab bar.
export type ToastPlacement = 'bottom' | 'top';

export interface ToastMessage {
  id: number;
  tone: StatusTone;
  message: string;
  placement: ToastPlacement;
}

export interface ToastOptions {
  placement?: ToastPlacement;
}

interface ToastState {
  toast: ToastMessage | null;
  show: (message: string, tone?: StatusTone, options?: ToastOptions) => void;
  dismiss: () => void;
}

let nextId = 1;

export const useToastStore = create<ToastState>(set => ({
  toast: null,
  show: (message, tone = 'info', { placement = 'top' } = {}): void => set({ toast: { id: nextId++, tone, message, placement } }),
  dismiss: (): void => set({ toast: null }),
}));
