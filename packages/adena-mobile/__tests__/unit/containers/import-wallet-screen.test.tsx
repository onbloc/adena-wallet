import Clipboard from '@react-native-clipboard/clipboard';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, AppStateEvent, Platform } from 'react-native';

import { ImportWalletScreen } from '../../../src/containers/onboarding/import-wallet-screen';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { renderScreen, resetStores } from '../../helpers/render-screen';
import { TEST_MNEMONIC } from '../../helpers/test-container';

describe('ImportWalletScreen', () => {
  beforeEach(() => {
    resetStores();
    jest.mocked(Clipboard.getString).mockReset().mockResolvedValue('');
    jest.mocked(Clipboard.setString).mockReset();
  });

  it('rejects an invalid phrase and clears the error on edit', async () => {
    const { navigation } = await renderScreen(ImportWalletScreen);
    const input = screen.getByLabelText('Recovery phrase');

    await fireEvent.changeText(input, 'not a real phrase');
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByText('Check the words and their order.')).toBeTruthy();
    expect(navigation.navigate).not.toHaveBeenCalled();

    await fireEvent.changeText(input, 'not a real phrase either');
    expect(screen.queryByText('Check the words and their order.')).toBeNull();
  });

  it('keeps Continue off while empty and shows no word counter', async () => {
    const { navigation } = await renderScreen(ImportWalletScreen);

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));
    expect(navigation.navigate).not.toHaveBeenCalled();

    await fireEvent.changeText(screen.getByLabelText('Recovery phrase'), 'one  two three');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(screen.queryByText('3 words')).toBeNull();
  });

  it('normalizes a valid phrase and moves on to the account list', async () => {
    const { navigation } = await renderScreen(ImportWalletScreen);

    await fireEvent.changeText(screen.getByLabelText('Recovery phrase'), `  ${TEST_MNEMONIC.toUpperCase().replace(/ /g, '   ')} `);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(useOnboardingStore.getState().mnemonic).toBe(TEST_MNEMONIC);
    expect(navigation.navigate).toHaveBeenCalledWith('SelectAccounts');

    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('pastes the phrase from the clipboard', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(`\n${TEST_MNEMONIC.replace(/ /g, '\n')}  `);
    await renderScreen(ImportWalletScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    await waitFor(() => expect(screen.getByDisplayValue(TEST_MNEMONIC)).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it.each([
    ['as copied', TEST_MNEMONIC],
    ['with line breaks and capitals', `\n${TEST_MNEMONIC.toUpperCase().replace(/ /g, '\n')}  `],
  ])('clears the clipboard after pasting a phrase %s', async (_label, copied) => {
    jest.mocked(Clipboard.getString).mockResolvedValue(copied);
    await renderScreen(ImportWalletScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    await waitFor(() => expect(Clipboard.setString).toHaveBeenCalledWith(''));
  });

  it('leaves a clipboard that changed after the paste', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValueOnce(TEST_MNEMONIC).mockResolvedValueOnce('something else');
    await renderScreen(ImportWalletScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    await waitFor(() => expect(Clipboard.getString).toHaveBeenCalledTimes(2));
    expect(Clipboard.setString).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue(TEST_MNEMONIC)).toBeTruthy();
  });

  it('leaves the clipboard when the pasted text is not a recovery phrase', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValue('not a real phrase');
    await renderScreen(ImportWalletScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    await waitFor(() => expect(screen.getByDisplayValue('not a real phrase')).toBeTruthy());
    expect(Clipboard.setString).not.toHaveBeenCalled();
  });

  it('keeps the pasted phrase when the clipboard cannot be cleared', async () => {
    jest.mocked(Clipboard.getString).mockResolvedValue(TEST_MNEMONIC);
    jest.mocked(Clipboard.setString).mockImplementationOnce(() => {
      throw new Error('unavailable');
    });
    await renderScreen(ImportWalletScreen);

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    await waitFor(() => expect(Clipboard.setString).toHaveBeenCalled());
    expect(screen.getByDisplayValue(TEST_MNEMONIC)).toBeTruthy();
  });

  describe('when focus is lost before the wipe on Android', () => {
    let focus: (() => void) | undefined;
    let original: typeof AppState.addEventListener | undefined;
    const remove = jest.fn(() => {
      focus = undefined;
    });

    beforeEach(() => {
      focus = undefined;
      remove.mockClear();
      jest.replaceProperty(Platform, 'OS', 'android');
      // The preset already mocks it, so its implementation is put back by hand.
      const mocked = jest.mocked(AppState.addEventListener);

      original = mocked.getMockImplementation();
      mocked.mockImplementation((type: AppStateEvent, handler) => {
        if (type !== 'focus') {
          return { remove: jest.fn() } as never;
        }

        focus = handler as () => void;
        return { remove } as never;
      });
    });

    afterEach(() => {
      jest.mocked(AppState.addEventListener).mockImplementation(original!);
      jest.restoreAllMocks();
    });

    const pasteUnreadable = async () => {
      jest.mocked(Clipboard.getString).mockResolvedValueOnce(TEST_MNEMONIC).mockResolvedValueOnce('');
      const view = await renderScreen(ImportWalletScreen);

      await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
      await waitFor(() => expect(focus).toBeDefined());
      expect(Clipboard.setString).not.toHaveBeenCalled();
      return view;
    };

    const regainFocus = () => act(async () => focus?.());

    it('clears the same text once focus returns, also after the screen is gone', async () => {
      const { unmount } = await pasteUnreadable();

      await unmount();
      jest.mocked(Clipboard.getString).mockResolvedValueOnce(TEST_MNEMONIC);

      await regainFocus();

      expect(Clipboard.setString).toHaveBeenCalledWith('');
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it('retries when focus returns while the comparison read is still pending', async () => {
      let answer: (text: string) => void = () => undefined;

      jest.mocked(Clipboard.getString)
        .mockResolvedValueOnce(TEST_MNEMONIC)
        .mockImplementationOnce(() => new Promise<string>((resolve) => {
          answer = resolve;
        }))
        .mockResolvedValueOnce(TEST_MNEMONIC);
      await renderScreen(ImportWalletScreen);

      await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
      await waitFor(() => expect(Clipboard.getString).toHaveBeenCalledTimes(2));
      await regainFocus();
      await act(async () => answer(''));

      await waitFor(() => expect(Clipboard.setString).toHaveBeenCalledWith(''));
      expect(remove).toHaveBeenCalledTimes(1);
    });

    it.each(['something else', ''])('leaves a clipboard holding "%s" and checks only once', async (current) => {
      await pasteUnreadable();
      jest.mocked(Clipboard.getString).mockResolvedValueOnce(current);

      await regainFocus();

      expect(Clipboard.setString).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledTimes(1);
    });
  });

  it('ignores an empty clipboard', async () => {
    await renderScreen(ImportWalletScreen);
    await fireEvent.changeText(screen.getByLabelText('Recovery phrase'), 'kept');

    await fireEvent.press(screen.getByRole('button', { name: 'Paste' }));

    expect(screen.getByDisplayValue('kept')).toBeTruthy();
  });
});
