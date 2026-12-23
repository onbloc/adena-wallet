import {
  BackupPasswordStrength,
  evaluateBackupPassword,
  evaluatePassword,
  findBackupPasswordIssue,
  findPasswordIssue,
  PasswordIssue,
  PasswordStrength,
} from '../../../src/security/password-policy';

describe('wallet password policy', () => {
  it('asks a new wallet password for the backup password level', () => {
    // 11 characters, zxcvbn score 4: only the length rejects it.
    expect(findPasswordIssue('tR7#kq9!Lm2')).toBe(PasswordIssue.WRONG_LENGTH);
    expect(findPasswordIssue('kf8#Qz!a')).toBe(PasswordIssue.WRONG_LENGTH);
    // 12+ characters, score 2.
    expect(findPasswordIssue('sunshine2024!')).toBe(PasswordIssue.TOO_SIMPLE);
    expect(findPasswordIssue('violet-orbit')).toBeNull();
  });

  it('labels a wallet password weak exactly when the policy rejects it', () => {
    for (const password of ['short', 'tR7#kq9!Lm2', 'sunshine2024!', 'aaaaaaaaaaaaaaaa', 'violet-orbit', 'correct horse battery', 'x'.repeat(257)]) {
      const evaluation = evaluatePassword(password);

      expect(evaluation.valid).toBe(findPasswordIssue(password) === null);
      expect(evaluation.strength === PasswordStrength.WEAK).toBe(!evaluation.valid);
    }

    expect(evaluatePassword('violet-orbit').strength).toBe(PasswordStrength.MEDIUM);
    expect(evaluatePassword('correct horse battery').strength).toBe(PasswordStrength.STRONG);
  });

  it('reports the first broken rule', () => {
    expect(findPasswordIssue('')).toBe(PasswordIssue.EMPTY);
    expect(findPasswordIssue('Ab3$xyz')).toBe(PasswordIssue.WRONG_LENGTH);
    expect(findPasswordIssue('x'.repeat(257))).toBe(PasswordIssue.WRONG_LENGTH);
    expect(findPasswordIssue('123456789012')).toBe(PasswordIssue.TOO_SIMPLE);
    expect(findPasswordIssue('correct horse battery', { confirm: 'other' })).toBe(PasswordIssue.NOT_MATCH);
    expect(findPasswordIssue('correct horse battery', { current: 'correct horse battery' })).toBe(PasswordIssue.SAME_AS_CURRENT);
    expect(findPasswordIssue('correct horse battery', { confirm: 'correct horse battery' })).toBeNull();
  });
});

describe('backup password policy (offline guessing)', () => {
  it('needs 12+ characters and zxcvbn 3+, like the wallet policy', () => {
    expect(findBackupPasswordIssue('sunshine2024!')).toBe(PasswordIssue.TOO_SIMPLE);
    expect(findBackupPasswordIssue('orbit lan 4')).toBe(PasswordIssue.WRONG_LENGTH);
    expect(findBackupPasswordIssue('x'.repeat(257))).toBe(PasswordIssue.WRONG_LENGTH);
    expect(findBackupPasswordIssue('')).toBe(PasswordIssue.EMPTY);
    expect(findBackupPasswordIssue('tangerine kayak', { confirm: 'other' })).toBe(PasswordIssue.NOT_MATCH);
    expect(findBackupPasswordIssue('tangerine kayak', { confirm: 'tangerine kayak' })).toBeNull();
  });

  it('labels a password weak exactly when the policy rejects it', () => {
    for (const password of ['sunshine2024!', 'orbit lan 4', 'abcdefghijkl', 'tangerine kayak', 'violet orbit lantern 42', 'zebra']) {
      const evaluation = evaluateBackupPassword(password);

      expect(evaluation.valid).toBe(findBackupPasswordIssue(password) === null);
      expect(evaluation.strength === BackupPasswordStrength.WEAK).toBe(!evaluation.valid);
    }

    expect(evaluateBackupPassword('tangerine kayak').strength).toBe(BackupPasswordStrength.GOOD);
    expect(evaluateBackupPassword('violet orbit lantern 42').strength).toBe(BackupPasswordStrength.STRONG);
  });
});
