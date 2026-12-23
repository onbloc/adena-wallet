import { useState } from 'react';

import { HIGH_SLIPPAGE_PERCENT, isValidSlippage } from '../../../domain/swap';

// Comma-decimal locales type "0,5" on the decimal pad.
export const parseSlippageText = (text: string): number | null => {
  const normalized = text.trim().replace(',', '.');

  return /^\d{1,2}(\.\d{1,2})?$/.test(normalized) ? Number(normalized) : null;
};

export const slippageWarningOf = (slippage: number | null): string | undefined => {
  if (slippage === null || !isValidSlippage(slippage)) {
    return undefined;
  }

  if (slippage > HIGH_SLIPPAGE_PERCENT) {
    return 'High slippage: your swap may be front-run and fill at a worse price.';
  }

  return slippage < 0.05 ? 'Very low slippage: the swap may fail.' : undefined;
};

export interface SlippageDraft {
  auto: boolean;
  text: string;
  error?: string;
  warning?: string;
  // In effect for the rows and previews: the valid draft, else the saved value (null for Auto).
  shown: number | null;
  // Loads the saved value into the editor.
  load: () => void;
  selectAuto: () => void;
  selectCustom: () => void;
  setText: (text: string) => void;
  // Stores a valid draft through `apply`, or puts the saved value back.
  commit: () => void;
}

// The slippage editor's draft. There is no Save: the draft is stored when the editor is left (back, blur or close),
// so the quote limits and the fee estimate follow only the final value.
export const useSlippageDraft = (saved: number | null, apply: (next: number | null) => void): SlippageDraft => {
  const [auto, setAuto] = useState(true);
  const [text, setText] = useState('');
  const parsed = parseSlippageText(text);
  // Null for Auto, undefined while the typed text is not a valid slippage.
  const draft = auto ? null : isValidSlippage(parsed) ? parsed : undefined;

  const load = (): void => {
    setAuto(saved === null);
    setText(saved === null ? '' : String(saved));
  };

  return {
    auto,
    text,
    error: !auto && text.length > 0 && !isValidSlippage(parsed) ? 'Enter 0.01% to 50% with up to two decimals.' : undefined,
    warning: slippageWarningOf(draft === undefined ? saved : draft),
    shown: draft === undefined ? saved : draft,
    load,
    selectAuto: (): void => {
      setAuto(true);
      setText('');
    },
    selectCustom: (): void => setAuto(false),
    setText,
    commit: (): void => (draft === undefined ? load() : apply(draft)),
  };
};
