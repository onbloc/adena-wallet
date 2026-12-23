import React, { ReactElement, useRef } from 'react';
import { TextInputInstance } from 'react-native';

import { Button, Text } from '../../atoms';
import { Screen, TextField, TopBar } from '../../molecules';

export interface AddNetworkPageProps {
  name: string;
  rpcUrl: string;
  chainId: string;
  onChangeName: (value: string) => void;
  onChangeRpcUrl: (value: string) => void;
  onChangeChainId: (value: string) => void;
  error?: string;
  submitting: boolean;
  onSubmit: () => void;
  onBack: () => void;
}

export const AddNetworkPage = (props: AddNetworkPageProps): ReactElement => {
  const rpcRef = useRef<TextInputInstance>(null);
  const chainIdRef = useRef<TextInputInstance>(null);
  const filled = Boolean(props.name.trim() && props.rpcUrl.trim() && props.chainId.trim());

  const handleSubmitEditing = (): void => {
    if (filled && !props.submitting) {
      props.onSubmit();
    }
  };

  return (
    <Screen
      header={<TopBar title='Add network' onBack={props.onBack} />}
      footer={(
        <Button
          label='Add network'
          loadingLabel='Checking node…'
          disabled={!filled}
          loading={props.submitting}
          onPress={props.onSubmit}
        />
      )}
    >
      <Text variant='body' color='secondary'>The chain ID must match the one the node reports. For AtomOne, enter the REST (LCD) URL.</Text>
      <TextField
        label='Network name'
        value={props.name}
        onChangeText={props.onChangeName}
        placeholder='My Gno node'
        autoCapitalize='words'
        returnKeyType='next'
        submitBehavior='submit'
        onSubmitEditing={() => rpcRef.current?.focus()}
      />
      <TextField
        ref={rpcRef}
        label='RPC URL'
        value={props.rpcUrl}
        onChangeText={props.onChangeRpcUrl}
        placeholder='https://rpc.example.com:443'
        autoCapitalize='none'
        autoCorrect={false}
        keyboardType='url'
        textContentType='URL'
        returnKeyType='next'
        submitBehavior='submit'
        onSubmitEditing={() => chainIdRef.current?.focus()}
      />
      <TextField
        ref={chainIdRef}
        label='Chain ID'
        value={props.chainId}
        onChangeText={props.onChangeChainId}
        placeholder='gnoland-1'
        autoCapitalize='none'
        autoCorrect={false}
        returnKeyType='go'
        submitBehavior='blurAndSubmit'
        onSubmitEditing={handleSubmitEditing}
        error={props.error}
      />
    </Screen>
  );
};
