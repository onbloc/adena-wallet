import { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { ReactElement, useRef, useState } from 'react';

import { AddNetworkPage } from '../../../components/pages';
import { toErrorMessage } from '../../../core/error-message';
import { useContainer } from '../../../di/container-provider';
import { MainStackParamList } from '../../../navigation/types';
import { useSessionStore } from '../../../stores/session.store';

export const AddNetworkScreen = ({ navigation }: NativeStackScreenProps<MainStackParamList, 'AddNetwork'>): ReactElement => {
  const { networkService } = useContainer();
  const bumpRevision = useSessionStore(state => state.bumpRevision);
  const [name, setName] = useState('');
  const [rpcUrl, setRpcUrl] = useState('');
  const [chainId, setChainId] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  // `submitting` reaches the button a render later; the ref blocks a second tap in between.
  const submittingRef = useRef(false);

  const handleChangeRpcUrl = (value: string): void => {
    setRpcUrl(value);
    setError(undefined);
  };

  const handleChangeChainId = (value: string): void => {
    setChainId(value);
    setError(undefined);
  };

  const handleSubmit = async (): Promise<void> => {
    if (submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    try {
      const network = await networkService.addCustomNetwork({ networkName: name, rpcUrl, chainId });

      networkService.selectNetwork(network.id);
      bumpRevision();
      // The screen is leaving; keep the guard set so nothing else is submitted.
      navigation.pop(2);
      return;
    }
    catch (submitError) {
      setError(toErrorMessage(submitError));
    }

    submittingRef.current = false;
    setSubmitting(false);
  };

  return (
    <AddNetworkPage
      name={name}
      rpcUrl={rpcUrl}
      chainId={chainId}
      onChangeName={setName}
      onChangeRpcUrl={handleChangeRpcUrl}
      onChangeChainId={handleChangeChainId}
      error={error}
      submitting={submitting}
      onSubmit={handleSubmit}
      onBack={navigation.goBack}
    />
  );
};
