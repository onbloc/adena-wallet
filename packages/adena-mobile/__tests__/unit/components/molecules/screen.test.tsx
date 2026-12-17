import { render, screen } from '@testing-library/react-native';
import React from 'react';
import { Platform, StyleProp, StyleSheet, ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Text } from '../../../../src/components/atoms';
import { Screen } from '../../../../src/components/molecules';

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };

type Node = { parent: Node | null; props: { style?: unknown } };

const ancestorsOf = <T extends Node>(node: T): T[] => (node.parent ? [node.parent as T, ...ancestorsOf(node.parent as T)] : []);

describe('Screen', () => {
  it('renders header, scrollable content and footer', async () => {
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Screen testID='screen' header={<Text>Header</Text>} footer={<Text>Footer</Text>}><Text>Body</Text></Screen>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId('screen')).toBeTruthy();
    expect(screen.getByText('Header')).toBeTruthy();
    expect(screen.getByText('Footer')).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
  });

  it('renders fixed content without footer on Android', async () => {
    const original = Platform.OS;

    Platform.OS = 'android';
    const { container } = await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Screen scrollable={false}><Text>Fixed</Text></Screen>
      </SafeAreaProvider>,
    );

    Platform.OS = original;
    expect(screen.getByText('Fixed')).toBeTruthy();
    expect(container.queryAll(node => node.type === 'RCTScrollView')).toHaveLength(0);
  });

  it('draws a backdrop behind the content from the top edge, ignoring touches', async () => {
    await render(
      <SafeAreaProvider initialMetrics={metrics}>
        <Screen backdrop={<Text>Backdrop</Text>}><Text>Body</Text></Screen>
      </SafeAreaProvider>,
    );

    const backdrop = screen.getByText('Backdrop').parent!;

    expect(backdrop.props.pointerEvents).toBe('none');
    expect(backdrop).toHaveStyle({ position: 'absolute', top: 0 });

    // Every view between the content and the root stays transparent, so the backdrop shows through.
    const ancestors = ancestorsOf(screen.getByText('Body'));
    const overBackdrop = ancestors.slice(0, ancestors.indexOf(backdrop.parent!));

    expect(overBackdrop.filter(node => StyleSheet.flatten(node.props.style as StyleProp<ViewStyle>)?.backgroundColor)).toEqual([]);
  });
});
