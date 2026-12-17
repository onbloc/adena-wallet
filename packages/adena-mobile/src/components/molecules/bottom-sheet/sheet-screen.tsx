import { NavigationState, ParamListBase, StackActions } from '@react-navigation/native';
import { NativeStackNavigationOptions, NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';

import { radius, useThemeColors } from '../../../theme';
import { SheetFrame } from './sheet-frame';
import { JS_SHEET, SheetPresentation } from './sheet-presentation';
import { sheetStore } from './sheet-store';

export const SHEET_ROUTE = 'Sheet';

export interface SheetRouteParams {
  id: string;
}

// Android: the native Material bottom sheet. iOS: a transparent modal hosting SheetPresentation, as iOS 26+
// insets partial-height native sheets from the screen edges.
export const useSheetScreenOptions = (): NativeStackNavigationOptions => {
  const surface = useThemeColors().background.surface;

  return useMemo(() => (JS_SHEET
    ? {
        headerShown: false,
        presentation: 'transparentModal',
        animation: 'fade',
        contentStyle: { backgroundColor: 'transparent' },
      }
    : {
        headerShown: false,
        presentation: 'formSheet',
        sheetAllowedDetents: 'fitToContents',
        sheetGrabberVisible: true,
        sheetCornerRadius: radius.sheet,
        contentStyle: { backgroundColor: surface },
      }), [surface]);
};

interface StateReader {
  getState: () => NavigationState | undefined;
}

// True when this screen lost focus to a sheet over it, which is still part of the screen.
export const isCoveredBySheet = (navigation: StateReader): boolean => {
  const state = navigation.getState();

  return state?.routes[state.index]?.name === SHEET_ROUTE;
};

type SheetScreenProps = NativeStackScreenProps<ParamListBase & { [SHEET_ROUTE]: SheetRouteParams }, typeof SHEET_ROUTE>;

// Generic sheet route: renders whatever the BottomSheet that pushed it currently describes.
export const SheetScreen = ({ navigation, route }: SheetScreenProps): ReactElement | null => {
  const { id } = route.params;
  const content = useSyncExternalStore(listener => sheetStore.subscribe(id, listener), () => sheetStore.getContent(id));
  const dismissible = content?.dismissible ?? true;

  useEffect(() => sheetStore.attach(id, () => {
    const state = navigation.getState();

    // The route may already be gone with its owner, e.g. popToTop after a send.
    if (state?.routes.some(stackRoute => stackRoute.key === route.key)) {
      navigation.dispatch({ ...StackActions.pop(), source: route.key, target: state.key });
    }
  }), [id, navigation, route.key]);

  useEffect(() => {
    const subscriptions = [
      navigation.addListener('transitionStart', (event) => {
        if (!event.data.closing) {
          sheetStore.getOwner(id)?.onWillOpen();
        }
      }),
      navigation.addListener('transitionEnd', (event) => {
        if (!event.data.closing) {
          sheetStore.getOwner(id)?.onOpened();
        }
      }),
      // Android back goes through JS; native swipes and scrim taps are handled by the owner.
      navigation.addListener('beforeRemove', (event) => {
        if (event.data.action.type === 'GO_BACK' && !sheetStore.isClosing(id) && sheetStore.getContent(id)?.dismissible === false) {
          event.preventDefault();
        }
      }),
    ];

    return (): void => subscriptions.forEach(unsubscribe => unsubscribe());
  }, [id, navigation]);

  // iOS: `modalInPresentation` blocks the swipe and the scrim tap.
  useLayoutEffect(() => navigation.setOptions({ gestureEnabled: dismissible }), [dismissible, navigation]);

  if (!content) {
    return null;
  }

  const frame = (
    <SheetFrame title={content.title} titleVariant={content.titleVariant} description={content.description} icon={content.icon} lead={content.lead} hideClose={content.hideClose} onClose={content.dismissible ? content.onClose : undefined}>
      {content.children}
    </SheetFrame>
  );

  // A scrim tap or drag is a user dismissal, like the native swipe: popping the route tells the owner.
  return JS_SHEET ? <SheetPresentation dismissible={dismissible} onDismiss={navigation.goBack}>{frame}</SheetPresentation> : frame;
};
