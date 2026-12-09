import { fireEvent, screen } from '@testing-library/react-native';

import { VerifyPhraseScreen } from '../../../../src/containers/onboarding/verify-phrase-screen';
import { useOnboardingStore } from '../../../../src/stores/onboarding.store';
import { renderScreen, resetStores } from '../../../helpers/render-screen';

const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

describe('VerifyPhraseScreen', () => {
  beforeEach(() => {
    resetStores();
    useOnboardingStore.setState({ mnemonic: PHRASE });
    // Picks positions 3 and 8 (indexes 2 and 7).
    jest.spyOn(Math, 'random').mockReturnValueOnce(2 / 12).mockReturnValueOnce(6 / 11);
  });

  afterEach(() => jest.restoreAllMocks());

  it('asks for two words and continues only when both match', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    expect(screen.getByText('Word #3')).toBeTruthy();
    expect(screen.getByText('Word #8')).toBeTruthy();

    await fireEvent.changeText(screen.getByTestId('verify-word-0'), 'able');
    await fireEvent.changeText(screen.getByTestId('verify-word-1'), 'absorb');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getAllByText('Incorrect word. Check your recovery phrase.')).toHaveLength(1);
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(useOnboardingStore.getState().phraseSaved).toBe(false);

    await fireEvent.changeText(screen.getByTestId('verify-word-1'), ' Abstract');
    expect(screen.queryByText('Incorrect word. Check your recovery phrase.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(useOnboardingStore.getState().phraseSaved).toBe(true);
    expect(navigation.navigate).toHaveBeenCalledWith('ProtectWallet');
  });

  it('goes back to the phrase', async () => {
    const { navigation } = await renderScreen(VerifyPhraseScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });
});
