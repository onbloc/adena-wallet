import React, { ReactElement } from 'react';
import { View } from 'react-native';

import { useThemeColors } from '../theme';

// Pins a sheet page to the bottom of the story frame over the scrim, as the sheet route presents it.
export const SheetBackdrop = ({ children }: { children: ReactElement }): ReactElement => {
  const colors = useThemeColors();

  return <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay.scrim }}>{children}</View>;
};

export const sheetDecorator = (Story: () => ReactElement): ReactElement => <SheetBackdrop><Story /></SheetBackdrop>;
