import { create } from 'zustand';

import { StatusTone } from '../theme/colors';

// 'top' is the completion banner (e.g. after a send); everything else uses the default bottom toast.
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
  show: (message, tone = 'info', { placement = 'bottom' } = {}): void => set({ toast: { id: nextId++, tone, message, placement } }),
  dismiss: (): void => set({ toast: null }),
}));
