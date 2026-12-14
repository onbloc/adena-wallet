import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { VerifyPhrasePage, VerifyPhrasePageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const WORDS = ['abandon', 'ability', 'able', 'about'];

const props = (overrides: Partial<VerifyPhrasePageProps> = {}): VerifyPhrasePageProps => ({
  slots: [null, null, null, null],
  chips: [3, 1, 0, 2].map((position, key) => ({ key, word: WORDS[position], used: false })),
  onPickChip: jest.fn(),
  onClearSlot: jest.fn(),
  incorrect: false,
  canContinue: false,
  onContinue: jest.fn(),
  onBack: jest.fn(),
  finishSheet: { visible: false, onBack: jest.fn(), onContinue: jest.fn() },
  ...overrides,
});

describe('VerifyPhrasePage', () => {
  it('shows an empty slot per word and the shuffled words', async () => {
    const page = props();

    await renderPage(<VerifyPhrasePage {...page} />);

    expect(screen.getByText('Let’s confirm you got it right')).toBeTruthy();
    expect(screen.getAllByText('Select word')).toHaveLength(4);
    await fireEvent.press(screen.getByText('able'));
    expect(page.onPickChip).toHaveBeenCalledWith(3);
    expect(screen.getByTestId('verify-phrase-continue')).toBeDisabled();

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('clears a filled slot and ignores used chips', async () => {
    const page = props({
      slots: ['abandon', null, null, null],
      chips: [3, 1, 0, 2].map((position, key) => ({ key, word: WORDS[position], used: position === 0 })),
    });

    await renderPage(<VerifyPhrasePage {...page} />);
    await fireEvent.press(screen.getByTestId('verify-slot-1'));
    expect(page.onClearSlot).toHaveBeenCalledWith(0);

    await fireEvent.press(screen.getByTestId('verify-chip-2'));
    expect(page.onPickChip).not.toHaveBeenCalled();
  });

  it('flags a wrong order', async () => {
    await renderPage(<VerifyPhrasePage {...props({ slots: ['ability', 'abandon', 'able', 'about'], incorrect: true })} />);

    expect(screen.getByTestId('verify-phrase-error')).toBeTruthy();
    expect(screen.getByTestId('verify-phrase-continue')).toBeDisabled();
  });

  it('asks for the acknowledgement before finishing', async () => {
    const finishSheet = { visible: true, onBack: jest.fn(), onContinue: jest.fn() };

    await renderPage(<VerifyPhrasePage {...props({ slots: WORDS, canContinue: true, finishSheet })} />);

    expect(screen.getByText('Before you finish...')).toBeTruthy();
    expect(screen.getByTestId('verify-finish-continue')).toBeDisabled();
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByTestId('verify-finish-continue'));
    expect(finishSheet.onContinue).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('verify-finish-back'));
    expect(finishSheet.onBack).toHaveBeenCalledTimes(1);
  });
});
