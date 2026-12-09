import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { VerifyPhrasePage, VerifyPhrasePageProps } from '../../../../src/components/pages';
import { renderPage } from './render-page';

const props = (overrides: Partial<VerifyPhrasePageProps> = {}): VerifyPhrasePageProps => ({
  words: [{ position: 3, value: '' }, { position: 8, value: '' }],
  onChangeWord: jest.fn(),
  onContinue: jest.fn(),
  onBack: jest.fn(),
  ...overrides,
});

describe('VerifyPhrasePage', () => {
  it('asks for each word by its position and reports edits by field', async () => {
    const page = props();

    await renderPage(<VerifyPhrasePage {...page} />);

    expect(screen.getByText('Verify your recovery phrase')).toBeTruthy();
    expect(screen.getByText('Word #3')).toBeTruthy();
    expect(screen.getByText('Word #8')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('verify-word-1'), 'abstract');
    expect(page.onChangeWord).toHaveBeenCalledWith(1, 'abstract');

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(page.onBack).toHaveBeenCalledTimes(1);
  });

  it('keeps Continue off until every word is entered', async () => {
    const page = props({ words: [{ position: 3, value: 'able' }, { position: 8, value: ' ' }] });

    await renderPage(<VerifyPhrasePage {...page} />);
    await fireEvent.press(screen.getByTestId('verify-phrase-continue'));
    await fireEvent(screen.getByTestId('verify-word-1'), 'submitEditing');

    expect(page.onContinue).not.toHaveBeenCalled();
  });

  it('continues from the button or the last field once filled', async () => {
    const page = props({ words: [{ position: 3, value: 'able' }, { position: 8, value: 'abstract' }] });

    await renderPage(<VerifyPhrasePage {...page} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    await fireEvent(screen.getByTestId('verify-word-1'), 'submitEditing');

    expect(page.onContinue).toHaveBeenCalledTimes(2);
  });

  it('marks a wrong word', async () => {
    await renderPage(<VerifyPhrasePage {...props({ words: [{ position: 3, value: 'able' }, { position: 8, value: 'absorb', incorrect: true }] })} />);

    expect(screen.getAllByText('Incorrect word. Check your recovery phrase.')).toHaveLength(1);
  });
});
