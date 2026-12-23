import { act, fireEvent, screen } from '@testing-library/react-native';

import { SHEET_EXIT_MS } from '../../../../src/components/molecules';
import { VerifyPhraseScreen } from '../../../../src/containers/onboarding/verify-phrase-screen';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { renderScreen, resetStores } from '../../../helpers/render-screen';

const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const WORDS = PHRASE.split(' ');

const pickInOrder = async (words: string[]): Promise<void> => {
  for (const word of words) {
    await fireEvent.press(screen.getByText(word, { exact: true }));
  }
};

describe('VerifyPhraseScreen', () => {
  beforeEach(() => {
    resetStores();
    useOnboardingStore.setState({ mnemonic: PHRASE });
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('continues once the words are in order and the user acknowledges it', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    expect(screen.getAllByText('Select word')).toHaveLength(12);
    await pickInOrder(WORDS);
    expect(screen.queryByTestId('verify-phrase-error')).toBeNull();

    await fireEvent.press(screen.getByTestId('verify-phrase-continue'));
    expect(screen.getByText('Before you finish...')).toBeTruthy();
    expect(useOnboardingStore.getState().phraseSaved).toBe(false);

    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByTestId('verify-finish-continue'));
    await act(() => jest.advanceTimersByTime(SHEET_EXIT_MS));

    expect(useOnboardingStore.getState().phraseSaved).toBe(true);
    expect(navigation.navigate).toHaveBeenCalledWith('PushNotifications');
  });

  it('keeps Continue off for a wrong order until it is fixed', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    await pickInOrder([WORDS[1], WORDS[0], ...WORDS.slice(2)]);
    expect(screen.getByTestId('verify-phrase-error')).toBeTruthy();
    expect(screen.getByTestId('verify-phrase-continue')).toBeDisabled();

    // Clearing the first two slots and picking again fixes the order.
    await fireEvent.press(screen.getByTestId('verify-slot-1'));
    await fireEvent.press(screen.getByTestId('verify-slot-2'));
    await pickInOrder([WORDS[0], WORDS[1]]);

    expect(screen.queryByTestId('verify-phrase-error')).toBeNull();
    expect(screen.getByTestId('verify-phrase-continue')).toBeEnabled();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('stays when the acknowledgement is dismissed', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    await pickInOrder(WORDS);
    await fireEvent.press(screen.getByTestId('verify-phrase-continue'));
    await fireEvent.press(screen.getByTestId('verify-finish-back'));
    await act(() => jest.advanceTimersByTime(SHEET_EXIT_MS));

    expect(useOnboardingStore.getState().phraseSaved).toBe(false);
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('goes back to the phrase', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
