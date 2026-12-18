import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native';
import { createNativeStackNavigator, NativeStackScreenProps } from '@react-navigation/native-stack';
import { act, render } from '@testing-library/react-native';
import React, { ReactElement } from 'react';
import { Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SHEET_ROUTE } from '../../../src/components/molecules';
import { useWhenOnTop } from '../../../src/hooks/use-when-on-top';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef<ParamListBase>();
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

// The screen under test hands its leave steps out, so the test decides when the awaited work "finishes".
let leave: (() => void) | undefined;
let leaveRelative: (() => void) | undefined;

const WorkScreen = ({ navigation, route }: NativeStackScreenProps<ParamListBase>): ReactElement => {
  const whenOnTop = useWhenOnTop(navigation, route.key);
  const whenFocused = useWhenOnTop(navigation, route.key, { relative: true });

  leave = (): void => whenOnTop(() => navigation.popToTop());
  leaveRelative = (): void => whenFocused(() => navigation.goBack());

  return <Text>Work</Text>;
};

const Plain = (): ReactElement => <Text>screen</Text>;

const renderStack = async (): Promise<void> => {
  await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <NavigationContainer ref={navigationRef}>
        <Stack.Navigator>
          <Stack.Screen name='Home' component={Plain} />
          <Stack.Screen name='Work' component={WorkScreen} />
          <Stack.Screen name='DappRequest' component={Plain} />
          <Stack.Screen name={SHEET_ROUTE} component={Plain} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>,
  );
  await act(async () => navigationRef.navigate('Work'));
};

const routeNames = (): string[] | undefined => navigationRef.getRootState()?.routes.map(route => route.name);

describe('useWhenOnTop', () => {
  beforeEach(() => {
    leave = undefined;
    leaveRelative = undefined;
  });

  it('leaves at once when the screen is on top', async () => {
    await renderStack();

    await act(async () => leave?.());

    expect(routeNames()).toEqual(['Home']);
  });

  it('leaves at once when only its own sheet covers it', async () => {
    await renderStack();
    await act(async () => navigationRef.navigate(SHEET_ROUTE, { id: 'own' }));

    await act(async () => leave?.());

    expect(routeNames()).toEqual(['Home']);
  });

  it('keeps a screen pushed over it and leaves once it is back on top', async () => {
    await renderStack();
    await act(async () => navigationRef.navigate('DappRequest'));

    await act(async () => leave?.());
    expect(routeNames()).toEqual(['Home', 'Work', 'DappRequest']);

    await act(async () => navigationRef.goBack());
    expect(routeNames()).toEqual(['Home']);
  });

  it('waits for its own sheet to close before a step that pops from the top', async () => {
    await renderStack();
    await act(async () => navigationRef.navigate(SHEET_ROUTE, { id: 'own' }));

    await act(async () => leaveRelative?.());
    expect(routeNames()).toEqual(['Home', 'Work', SHEET_ROUTE]);

    await act(async () => navigationRef.goBack());
    expect(routeNames()).toEqual(['Home']);
  });
});
