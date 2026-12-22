import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React, { ComponentType, ReactElement } from 'react';
import { AppState, AppStateStatus, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SHEET_EXIT_MS, SHEET_ROUTE, SheetScreen } from '../../../src/components/molecules';
import { RecoveryPhraseScreen } from '../../../src/containers/main/recovery-phrase-screen';
import { BackupPhraseScreen } from '../../../src/containers/onboarding/backup-phrase-screen';
import { VerifyPhraseScreen } from '../../../src/containers/onboarding/verify-phrase-screen';
import { ContainerProvider } from '../../../src/di/container-provider';
import NativeAdenaScreenshot from '../../../src/native/NativeAdenaScreenshot';
import { AFTER_WALLET_SETUP } from '../../../src/navigation/onboarding-routes';
import { useOnboardingStore } from '../../../src/stores/onboarding.store';
import { createQueryClient, resetStores, SAFE_AREA_METRICS, setupWallet, TestEnv } from '../../helpers/render-screen';
import { createTestContainer, TEST_MNEMONIC, TEST_PASSWORD } from '../../helpers/test-container';

jest.mock('../../../src/native/NativeAdenaScreenshot', () => ({
  __esModule: true,
  default: jest.requireActual<typeof import('../../helpers/fake-screenshot')>('../../helpers/fake-screenshot').fakeScreenshot(),
}));

const native = NativeAdenaScreenshot as unknown as ReturnType<typeof import('../../helpers/fake-screenshot').fakeScreenshot>;

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef<ParamListBase>();
const Plain = (): ReactElement => <Text>screen</Text>;
const WORDS = TEST_MNEMONIC.split(' ');

const renderStack = async (env: TestEnv): Promise<void> => {
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <ContainerProvider container={env.container}>
        <QueryClientProvider client={createQueryClient()}>
          <NavigationContainer ref={navigationRef}>
            <Stack.Navigator>
              <Stack.Screen name='Main' component={Plain} />
              <Stack.Screen name='BackupPhrase' component={BackupPhraseScreen as ComponentType} />
              <Stack.Screen name='VerifyPhrase' component={VerifyPhraseScreen as ComponentType} />
              <Stack.Screen name='RecoveryPhrase' component={RecoveryPhraseScreen as ComponentType} />
              <Stack.Screen name={AFTER_WALLET_SETUP} component={Plain} />
              <Stack.Screen name={SHEET_ROUTE} component={SheetScreen as ComponentType} />
            </Stack.Navigator>
          </NavigationContainer>
        </QueryClientProvider>
      </ContainerProvider>
    </SafeAreaProvider>,
  );
};

const routeNames = (): string[] => navigationRef.getRootState()!.routes.map(route => route.name);
const press = (testID: string) => act(async () => fireEvent.press(screen.getByTestId(testID)));
const wait = () => act(async () => jest.advanceTimersByTime(SHEET_EXIT_MS));
const takeScreenshot = () => act(async () => native.take());
const warnings = (): number => screen.queryAllByText('Screenshot taken', { includeHiddenElements: true }).length;
const acknowledge = () => act(async () => fireEvent.press(screen.getByRole('button', { name: 'OK' })));

const pickInOrder = async (): Promise<void> => {
  for (let index = 0; index < WORDS.length; index++) {
    const chips = screen.getAllByTestId(/^verify-chip-/);
    const chip = chips.find(item => item.props.accessibilityState?.disabled !== true && JSON.stringify(item.toJSON()).includes(`"${WORDS[index]}"`));

    await act(async () => fireEvent.press(chip!));
  }
};

const openFinishSheet = async (): Promise<void> => {
  await pickInOrder();
  await press('verify-phrase-continue');
  await wait();
};

const confirmFinishSheet = async (): Promise<void> => {
  await act(async () => fireEvent.press(screen.getByRole('checkbox')));
  await press('verify-finish-continue');
  await wait();
};

const onboardingToFinishSheet = async (): Promise<void> => {
  useOnboardingStore.setState({ mnemonic: TEST_MNEMONIC });
  await renderStack(createTestContainer());
  await act(async () => navigationRef.navigate('BackupPhrase'));
  await press('backup-reveal');
  await press('backup-continue');
  await openFinishSheet();
  expect(routeNames()).toEqual(['Main', 'BackupPhrase', 'VerifyPhrase', SHEET_ROUTE]);
};

describe('screenshot warning across the navigation stack', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetStores();
    native.listeners.clear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('warns once, for the screen in front, when the phrase screen below also shows the words', async () => {
    await onboardingToFinishSheet();

    await takeScreenshot();
    await press('verify-finish-back');
    await wait();
    expect(warnings()).toBe(1);

    await acknowledge();
    await act(async () => navigationRef.goBack());
    await wait();

    expect(routeNames()).toEqual(['Main', 'BackupPhrase']);
    expect(warnings()).toBe(0);
  });

  it('moves on from the onboarding verification only after the warning is acknowledged', async () => {
    await onboardingToFinishSheet();
    await takeScreenshot();

    await confirmFinishSheet();
    expect(warnings()).toBe(1);
    expect(routeNames()).toEqual(['Main', 'BackupPhrase', 'VerifyPhrase']);

    await acknowledge();
    await wait();

    expect(routeNames()).toEqual(['Main', 'BackupPhrase', 'VerifyPhrase', AFTER_WALLET_SETUP]);
  });

  it.each([
    ['', false],
    [', also after the app was left to delete the image', true],
  ])('returns from the backup verification only after the warning is acknowledged%s', async (_name, leavesApp) => {
    const listeners: ((state: AppStateStatus) => void)[] = [];

    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listeners.push(handler as (state: AppStateStatus) => void);
      return { remove: jest.fn() } as never;
    });
    const { env, account } = await setupWallet();

    env.container.backupReminder.require(account.keyringId);

    await renderStack(env);
    await act(async () => navigationRef.navigate('RecoveryPhrase', { keyringId: account.keyringId, backup: true }));
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Reveal' })));
    await wait();
    await act(async () => fireEvent.changeText(screen.getByLabelText('Password'), TEST_PASSWORD));
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Reveal phrase' })));
    await wait();
    await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Continue' })));
    await openFinishSheet();
    await takeScreenshot();

    await confirmFinishSheet();
    expect(warnings()).toBe(1);
    expect(routeNames()).toEqual(['Main', 'RecoveryPhrase']);

    if (leavesApp) {
      await act(async () => listeners.forEach(listener => listener('background')));
      await act(async () => listeners.forEach(listener => listener('active')));
    }

    await acknowledge();
    await wait();

    expect(routeNames()).toEqual(['Main']);
    expect(env.container.backupReminder.getKeyringId()).toBeNull();
  });
});
