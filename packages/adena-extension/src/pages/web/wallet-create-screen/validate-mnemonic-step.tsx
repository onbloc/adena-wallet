import { stringFromBase64 } from '@common/utils/encoding-util';
import { View, WebButton, WebText } from '@components/atoms';
import { WebSeedValidateInputItem } from '@components/atoms/web-seed-validate-input-item';
import { WebTitleWithDescription } from '@components/molecules';
import { UseWalletCreateReturn } from '@hooks/web/use-wallet-create-screen';
import { ReactElement, useCallback, useMemo, useState } from 'react';
import styled from 'styled-components';

const StyledContainer = styled(View)`
  width: 100%;
  row-gap: 24px;
`;

// Uniformly samples two distinct indexes from [0, total). Equivalent to
// picking a random pair from C(total, 2) — the second index is drawn from
// the remaining (total - 1) slots and shifted past the first when needed.
export const pickTwoDistinctIndexes = (total: number): number[] => {
  if (total < 2) {
    throw new Error('pickTwoDistinctIndexes requires total >= 2');
  }
  const first = Math.floor(Math.random() * total);
  let second = Math.floor(Math.random() * (total - 1));
  if (second >= first) {
    second += 1;
  }
  return [first, second].sort((a, b) => a - b);
};

const seedWords = (seeds: string): string[] => stringFromBase64(seeds).trim().split(/\s+/);

const ValidateMnemonicStep = ({
  useWalletCreateScreenReturn,
}: {
  useWalletCreateScreenReturn: UseWalletCreateReturn;
}): ReactElement => {
  const { seeds, onClickNext } = useWalletCreateScreenReturn;

  const [firstSeed, setFirstSeed] = useState('');
  const [secondSeed, setSecondSeed] = useState('');
  const [firstSeedError, setFirstSeedError] = useState(false);
  const [secondSeedError, setSecondSeedError] = useState(false);

  // Picked once across the whole phrase (12 or 24 words).
  const [validateSeedIndexes] = useState<number[]>(() => {
    const words = seedWords(seeds);
    const indexes = words.length >= 2 ? pickTwoDistinctIndexes(words.length) : [];

    words.fill('');
    return indexes;
  });

  const availableToNext = useMemo(() => {
    return firstSeed.length > 0 && secondSeed.length > 0;
  }, [firstSeed, secondSeed]);

  const hasValidatedIndexes = useMemo(() => {
    return validateSeedIndexes.length === 2;
  }, [validateSeedIndexes]);

  const validate = useCallback(() => {
    if (!availableToNext || validateSeedIndexes.length !== 2) {
      return;
    }

    // Compared at the asked positions, so a word that repeats elsewhere in the phrase still counts.
    const words = seedWords(seeds);
    const isValidateFirstSeed = words[validateSeedIndexes[0]] === firstSeed.trim();
    const isValidateSecondSeed = words[validateSeedIndexes[1]] === secondSeed.trim();

    words.fill('');

    if (!isValidateFirstSeed) {
      setFirstSeedError(true);
    }
    if (!isValidateSecondSeed) {
      setSecondSeedError(true);
    }

    if (isValidateFirstSeed && isValidateSecondSeed) {
      onClickNext();
    }
  }, [firstSeed, secondSeed, seeds, validateSeedIndexes, availableToNext, onClickNext]);

  const onChangeFirstSeed = useCallback((value: string) => {
    setFirstSeed(value);
    setFirstSeedError(false);
  }, []);

  const onChangeSecondSeed = useCallback((value: string) => {
    setSecondSeed(value);
    setSecondSeedError(false);
  }, []);

  return (
    <StyledContainer>
      <WebTitleWithDescription
        title='Verify Your Seed Phrase'
        description='Enter the requested words from your seed phrase in the fields below.'
        marginBottom={-6}
      />

      {hasValidatedIndexes && (
        <View style={{ width: '100%', gap: 16 }}>
          <WebSeedValidateInputItem
            index={validateSeedIndexes[0]}
            value={firstSeed}
            error={firstSeedError}
            onChange={onChangeFirstSeed}
          />
          <WebSeedValidateInputItem
            index={validateSeedIndexes[1]}
            value={secondSeed}
            error={secondSeedError}
            onChange={onChangeSecondSeed}
          />
        </View>
      )}

      <WebButton
        figure='primary'
        size='small'
        onClick={validate}
        disabled={!availableToNext}
        rightIcon='chevronRight'
        style={{ justifyContent: 'center' }}
      >
        <WebText type='title4'>Next</WebText>
      </WebButton>
    </StyledContainer>
  );
};

export default ValidateMnemonicStep;
