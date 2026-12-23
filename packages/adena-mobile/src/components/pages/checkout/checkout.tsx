import React, { ReactElement } from 'react';
import { Pressable, PressableStateCallbackType, StyleProp, View, ViewStyle } from 'react-native';

import { useThemeColors } from '../../../theme';
import { Icon, Text } from '../../atoms';
import { EmptyState, Screen, TopBar } from '../../molecules';
import { useStyles } from './checkout.styles';

export interface CheckoutProviderView {
  id: string;
  name: string;
  // e.g. "Debit card · Apple Pay".
  paymentMethods: string;
}

export interface CheckoutPageProps {
  tokenName: string;
  providers: CheckoutProviderView[];
  onSelectProvider: (id: string) => void;
  onBack: () => void;
}

const ProviderRow = ({ provider, onPress }: { provider: CheckoutProviderView; onPress: () => void }): ReactElement => {
  const styles = useStyles();
  const colors = useThemeColors();
  const stylePressable = ({ pressed }: PressableStateCallbackType): StyleProp<ViewStyle> => [styles.provider, pressed && styles.providerPressed];

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={[provider.name, provider.paymentMethods].filter(Boolean).join(', ')}
      onPress={onPress}
      style={stylePressable}
      testID={`checkout-provider-${provider.id}`}
    >
      <View style={styles.providerText}>
        <Text variant='row' numberOfLines={1}>{provider.name}</Text>
        {provider.paymentMethods ? <Text variant='meta' color='secondary' numberOfLines={1}>{provider.paymentMethods}</Text> : null}
      </View>
      <Icon name='chevronRight' size={20} color={colors.icon.primary} />
    </Pressable>
  );
};

export const CheckoutPage = (props: CheckoutPageProps): ReactElement => (
  <Screen
    header={<TopBar title='Checkout with' onBack={props.onBack} />}
    footer={props.providers.length > 0 && (
      <Text variant='meta' color='secondary' align='center'>
        You’ll continue to the provider’s portal to see the fees associated with your transaction.
      </Text>
    )}
  >
    {props.providers.length === 0
      ? <EmptyState title='No providers available' description={`No payment provider supports ${props.tokenName} yet.`} />
      : (
          <View>
            {props.providers.map(provider => <ProviderRow key={provider.id} provider={provider} onPress={() => props.onSelectProvider(provider.id)} />)}
          </View>
        )}
  </Screen>
);
