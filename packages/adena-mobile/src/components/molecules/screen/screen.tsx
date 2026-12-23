import React, { PropsWithChildren, ReactElement, ReactNode, useRef } from 'react';
import { KeyboardAvoidingView, Platform, RefreshControlProps, ScrollView, ScrollViewInstance, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useKeepFocusedInputVisible } from '../../../hooks/use-keep-focused-input-visible';
import { useStyles } from './screen.styles';

export interface ScreenProps {
  header?: ReactNode;
  footer?: ReactNode;
  scrollable?: boolean;
  // Pull-to-refresh control for the scrollable content.
  refreshControl?: ReactElement<RefreshControlProps>;
  // Drawn behind everything from the top edge of the screen, e.g. a hero image.
  backdrop?: ReactNode;
  testID?: string;
}

// A modal sheet has no top inset; `maximum` keeps a 20pt gap there instead of drawing the top bar on the sheet's edge.
const SAFE_AREA_EDGES = { top: 'maximum', bottom: 'additive' } as const;

// Page template: safe area, 24px screen inset, optional pinned header and footer.
export const Screen = ({ header, footer, scrollable = true, refreshControl, backdrop, testID, children }: PropsWithChildren<ScreenProps>): ReactElement => {
  const styles = useStyles();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const keepFocusedInputVisible = useKeepFocusedInputVisible(scrollRef);

  return (
    <SafeAreaView testID={testID} style={[styles.root, styles.minTop]} edges={SAFE_AREA_EDGES}>
      {backdrop && <View style={styles.backdrop} pointerEvents='none'>{backdrop}</View>}
      {/* Transparent, so the backdrop shows through; the canvas color is on the safe area view. */}
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        onFocusCapture={scrollable ? keepFocusedInputVisible.onFocusCapture : undefined}
      >
        {header}
        {scrollable
          ? (
              <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.content}
                keyboardShouldPersistTaps='handled'
                refreshControl={refreshControl}
                onLayout={keepFocusedInputVisible.onLayout}
                onScroll={keepFocusedInputVisible.onScroll}
                scrollEventThrottle={16}
              >
                {children}
              </ScrollView>
            )
          : <View style={[styles.content, styles.fill]}>{children}</View>}
        {footer && <View style={styles.footer}>{footer}</View>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};
