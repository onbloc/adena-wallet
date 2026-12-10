import { stringToBase64 } from '@common/utils/encoding-util';
import { UseWalletCreateReturn } from '@hooks/web/use-wallet-create-screen';
import theme from '@styles/theme';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { ThemeProvider } from 'styled-components';

import ValidateMnemonicStep, { pickTwoDistinctIndexes } from './validate-mnemonic-step';

describe('pickTwoDistinctIndexes', () => {
  afterEach(() => {
    vi.spyOn(Math, 'random').mockRestore();
  });

  it('returns two distinct indexes', () => {
    for (let i = 0; i < 100; i++) {
      const [a, b] = pickTwoDistinctIndexes(12);
      expect(a).not.toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(12);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(12);
    }
  });

  it('returns indexes in ascending order', () => {
    for (let i = 0; i < 100; i++) {
      const [a, b] = pickTwoDistinctIndexes(12);
      expect(a).toBeLessThan(b);
    }
  });

  it('shifts the second index when the raw draw would collide with the first', () => {
    // Math.random sequence: 0.5 (first index → 6), 0.5 (second raw → 5,
    // shifted to 6+1=7 because 5 < 6 is false... wait 5 < 6 is true).
    // Use clearer values: first = 0.0 → 0, second raw = 0.0 → 0, shifted to 1.
    const spy = vi.spyOn(Math, 'random');
    spy.mockReturnValueOnce(0);
    spy.mockReturnValueOnce(0);
    expect(pickTwoDistinctIndexes(12)).toEqual([0, 1]);
  });

  it('keeps the second index unchanged when it is already below the first', () => {
    const spy = vi.spyOn(Math, 'random');
    // first = 0.5 → 6, second raw = 0.0 → 0, 0 < 6 so no shift → [0, 6]
    spy.mockReturnValueOnce(0.5);
    spy.mockReturnValueOnce(0);
    expect(pickTwoDistinctIndexes(12)).toEqual([0, 6]);
  });

  it('throws when total is less than 2', () => {
    expect(() => pickTwoDistinctIndexes(1)).toThrow();
    expect(() => pickTwoDistinctIndexes(0)).toThrow();
  });
});

describe('ValidateMnemonicStep', () => {
  // Word 1 repeats at position 20, so only position-based checks accept "able" for Word #20.
  const WORDS = Array.from({ length: 24 }, (_, index) => (index === 19 ? 'able' : `word${index + 1}`));
  WORDS[0] = 'able';

  const renderStep = (onClickNext = vi.fn()): ReturnType<typeof vi.fn> => {
    const hookReturn = { seeds: stringToBase64(WORDS.join(' ')), onClickNext } as unknown as UseWalletCreateReturn;

    render(
      <ThemeProvider theme={theme}>
        <ValidateMnemonicStep useWalletCreateScreenReturn={hookReturn} />
      </ThemeProvider>,
    );
    return onClickNext;
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('asks for words beyond the 12th in a 24-word phrase and accepts a repeated word at its position', () => {
    // first = floor(0.9 * 24) = 21, second raw = floor(0.83 * 23) = 19 -> [19, 21] (Word #20, Word #22).
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.9).mockReturnValueOnce(0.83);
    const onClickNext = renderStep();
    const [first, second] = screen.getAllByRole('textbox');

    expect(screen.getByText('Word #20')).toBeTruthy();
    expect(screen.getByText('Word #22')).toBeTruthy();
    fireEvent.change(first, { target: { value: 'able' } });
    fireEvent.change(second, { target: { value: 'word22' } });
    fireEvent.click(screen.getByText('Next'));

    expect(onClickNext).toHaveBeenCalledTimes(1);
  });

  it('rejects a word from another position', () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.9).mockReturnValueOnce(0.83);
    const onClickNext = renderStep();
    const [first, second] = screen.getAllByRole('textbox');

    fireEvent.change(first, { target: { value: 'word2' } });
    fireEvent.change(second, { target: { value: 'word22' } });
    fireEvent.click(screen.getByText('Next'));

    expect(onClickNext).not.toHaveBeenCalled();
  });
});
