import IconWarning from '@assets/web/warning.svg';
import { Row, View, WebButton, WebErrorText, WebImg, WebInput, WebText } from '@components/atoms';
import { CapsLockWarning } from '@components/atoms/caps-lock-warning';
import { TermsCheckbox } from '@components/molecules';
import { useCapsLock } from '@hooks/use-caps-lock';
import { ExportType } from '@hooks/web/wallet-export/use-wallet-export-screen';
import { getTheme } from '@styles/theme';
import React, { useCallback, useMemo, useState } from 'react';
import styled, { useTheme } from 'styled-components';

const StyledContainer = styled(View)`
  width: 100%;
  height: 344px;
  row-gap: 16px;
  align-items: flex-start;
`;

const StyledMessageBox = styled(View)`
  width: 100%;
  row-gap: 12px;
`;

const StyledWarnBox = styled(View)`
  width: 100%;
  gap: 8px;
  padding: 12px 8px;
  border-radius: 8px;
  border: 1px solid ${getTheme('webWarning', '_100')}0a;
  background: ${getTheme('webWarning', '_100')}14;
`;

const StyledInputBox = styled(View)`
  width: 100%;
  gap: 12px;
`;

const StyledTermsBox = styled(View)`
  gap: 16px;
  padding: 8px 0;
`;

interface WalletExportCheckPasswordProps {
  exportType: ExportType;
  checkPassword: (password: string) => Promise<boolean>;
  moveExport: (password: string) => Promise<void>;
}

const WalletExportCheckPassword: React.FC<WalletExportCheckPasswordProps> = ({
  exportType,
  checkPassword,
  moveExport,
}) => {
  const { capsLockOn, capsLockHandlers } = useCapsLock();
  const theme = useTheme();

  const [password, setPassword] = useState('');
  const [checkedTerm01, setCheckedTerm01] = useState(false);
  const [checkedTerm02, setCheckedTerm02] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const hasError = useMemo(() => {
    return errorMessage !== null;
  }, [errorMessage]);

  const title = useMemo(() => {
    if (exportType === 'PRIVATE_KEY') {
      return 'Export Private Key';
    }
    return 'Reveal Seed Phrase';
  }, [exportType]);

  const warningMessage = useMemo(() => {
    if (exportType === 'PRIVATE_KEY') {
      return 'You’re about to export your private key. Please carefully review the checklist below.';
    }
    return 'You’re about to reveal your seed phrase. Please carefully review the checklist below.';
  }, [exportType]);

  const term01Text = useMemo(() => {
    if (exportType === 'PRIVATE_KEY') {
      return 'Anyone with the private key will have full control over my funds.';
    }
    return 'Anyone with the phrase will have full control over my funds.';
  }, [exportType]);

  const term02Text = useMemo(() => {
    if (exportType === 'PRIVATE_KEY') {
      return 'I will never share my private key with anyone.';
    }
    return 'I will never share my seed phrase with anyone.';
  }, [exportType]);

  const availableCheckPassword = useMemo(() => {
    return checkedTerm01 && checkedTerm02;
  }, [checkedTerm01, checkedTerm02]);

  const onChangePassword = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const value = event.target.value;
    setErrorMessage(null);
    setPassword(value);
  }, []);

  const onClickNext = useCallback(async () => {
    if (!availableCheckPassword) {
      return;
    }
    const checkedPassword = await checkPassword(password);
    if (checkedPassword) {
      setPassword('');
      moveExport(password);
    }
    else {
      setErrorMessage('Invalid password');
    }
  }, [availableCheckPassword, password, checkPassword, moveExport]);

  return (
    <StyledContainer>
      <StyledMessageBox>
        <WebText type='headline2'>{title}</WebText>
        <StyledWarnBox>
          <Row style={{ gap: 4, alignItems: 'center' }}>
            <WebImg src={IconWarning} size={20} />
            <WebText type='title6' color={theme.webWarning._100}>
              Approach with caution!
            </WebText>
          </Row>
          <WebText type='body6' color={theme.webWarning._100} style={{ paddingLeft: 4 }}>
            {warningMessage}
          </WebText>
        </StyledWarnBox>
      </StyledMessageBox>

      <StyledInputBox>
        <WebInput
          {...capsLockHandlers}
          type='password'
          name='password'
          width='100%'
          placeholder='Password'
          value={password}
          onChange={onChangePassword}
          error={hasError}
        />
        {errorMessage && <WebErrorText text={errorMessage} />}
        <CapsLockWarning active={capsLockOn} />
      </StyledInputBox>

      <StyledTermsBox>
        <TermsCheckbox
          id='term01'
          checked={checkedTerm01}
          onChange={(): void => setCheckedTerm01(!checkedTerm01)}
          text={term01Text}
          tabIndex={1}
          margin='0'
          color={theme.webNeutral._500}
        />
        <TermsCheckbox
          id='term02'
          checked={checkedTerm02}
          onChange={(): void => setCheckedTerm02(!checkedTerm02)}
          text={term02Text}
          tabIndex={2}
          margin='0'
          color={theme.webNeutral._500}
        />
      </StyledTermsBox>

      <WebButton
        figure='primary'
        size='full'
        onClick={onClickNext}
        text='Next'
        rightIcon='chevronRight'
        disabled={!availableCheckPassword}
      />
    </StyledContainer>
  );
};

export default WalletExportCheckPassword;
