import React, { createContext, PropsWithChildren, ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, GestureResponderHandlers, Keyboard, LayoutChangeEvent, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { radius, spacing, useThemeColors } from '../../../theme';

// iOS 26+ draws partial-height native sheets floating, inset from the screen edges, with no API to attach them.
// So iOS presents the sheet route as a transparent modal and draws an edge-attached sheet here; Android keeps
// its native bottom sheet.
export const JS_SHEET = Platform.OS === 'ios';

const ENTER_MS = 280;
const EXIT_MS = 220;
// A drag this far, or this fast, closes the sheet; anything less springs back.
const CLOSE_DISTANCE = 96;
const CLOSE_VELOCITY = 0.9;

// Drag-to-close handlers for the sheet's top area (grabber and title). The content never closes the sheet,
// so dragging a scroll view down only scrolls it.
export const SheetDragContext = createContext<GestureResponderHandlers | undefined>(undefined);

export interface SheetPresentationProps {
  // False while the sheet must stay, e.g. during a signing request.
  dismissible: boolean;
  // The scrim was tapped or the sheet dragged down; the sheet has already slid away.
  onDismiss: () => void;
}

export const SheetPresentation = ({ dismissible, onDismiss, children }: PropsWithChildren<SheetPresentationProps>): ReactElement => {
  const colors = useThemeColors();
  const { height: windowHeight } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const [sheetHeight, setSheetHeight] = useState(0);
  const offset = useRef(new Animated.Value(windowHeight)).current;
  const scrim = useRef(new Animated.Value(0)).current;
  // Lifts the sheet above the keyboard with a transform, so the layout does not change while both animate.
  const keyboard = useRef(new Animated.Value(0)).current;
  // Keyboard height taken off the height cap. It shrinks before the sheet lifts and grows back only once the
  // sheet is down, so a tall sheet never rises past the safe area.
  const [keyboardCap, setKeyboardCap] = useState(0);
  const keyboardCapRef = useRef(0);
  const shownRef = useRef(false);
  const leavingRef = useRef(false);
  const latestRef = useRef({ dismissible, onDismiss, sheetHeight });

  latestRef.current = { dismissible, onDismiss, sheetHeight };

  useEffect(() => {
    const applyCap = (height: number): void => {
      keyboardCapRef.current = height;
      setKeyboardCap(height);
    };
    const follow = (height: number, duration: number): void => {
      if (height > keyboardCapRef.current) {
        applyCap(height);
      }

      Animated.timing(keyboard, { toValue: height, duration: duration || EXIT_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
        if (finished) {
          applyCap(height);
        }
      });
    };
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', event => follow(event.endCoordinates.height, event.duration)),
      Keyboard.addListener('keyboardWillHide', event => follow(0, event.duration)),
    ];

    return (): void => subscriptions.forEach(subscription => subscription.remove());
  }, [keyboard]);

  // Slides up once the content has been measured.
  useEffect(() => {
    if (sheetHeight === 0 || shownRef.current) {
      return;
    }

    shownRef.current = true;
    offset.setValue(sheetHeight);
    Animated.parallel([
      Animated.timing(offset, { toValue: 0, duration: ENTER_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(scrim, { toValue: 1, duration: ENTER_MS, useNativeDriver: true }),
    ]).start();
  }, [offset, scrim, sheetHeight]);

  const pan = useMemo(() => {
    const leave = (): void => {
      if (leavingRef.current) {
        return;
      }

      leavingRef.current = true;
      Animated.parallel([
        Animated.timing(offset, { toValue: latestRef.current.sheetHeight || windowHeight, duration: EXIT_MS, easing: Easing.in(Easing.cubic), useNativeDriver: true }),
        Animated.timing(scrim, { toValue: 0, duration: EXIT_MS, useNativeDriver: true }),
      ]).start(() => latestRef.current.onDismiss());
    };

    const settle = (): void => {
      Animated.spring(offset, { toValue: 0, bounciness: 0, useNativeDriver: true }).start();
    };

    return {
      leave,
      responder: PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => latestRef.current.dismissible && gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => offset.setValue(Math.max(0, gesture.dy)),
        onPanResponderRelease: (_, gesture) => (gesture.dy > CLOSE_DISTANCE || gesture.vy > CLOSE_VELOCITY ? leave() : settle()),
        onPanResponderTerminate: settle,
      }),
    };
  }, [offset, scrim, windowHeight]);

  const handleLayout = (event: LayoutChangeEvent): void => setSheetHeight(event.nativeEvent.layout.height);

  const handleScrimPress = (): void => {
    if (dismissible) {
      pan.leave();
    }
  };

  return (
    <View style={styles.root}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay.scrim, opacity: scrim }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleScrimPress} accessible={false} testID='sheet-scrim' />
      </Animated.View>
      <View style={styles.anchor} pointerEvents='box-none'>
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={dismissible ? pan.leave : undefined}
          onLayout={handleLayout}
          style={[
            styles.sheet,
            {
              backgroundColor: colors.background.surface,
              maxHeight: windowHeight - top - spacing.space12 - keyboardCap,
              transform: [{ translateY: Animated.subtract(offset, keyboard) }],
            },
          ]}
          testID='sheet-presentation'
        >
          <SheetDragContext value={pan.responder.panHandlers}>{children}</SheetDragContext>
        </Animated.View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  anchor: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, overflow: 'hidden' },
});
