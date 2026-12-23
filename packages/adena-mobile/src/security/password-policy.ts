import zxcvbn from 'zxcvbn';

// Shared by the wallet and backup passwords: copied data can be guessed offline.
// Applies to new passwords only, never to unlocking.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;
const MIN_VALID_SCORE = 3;

export const PasswordStrength = {
  WEAK: 'weak',
  MEDIUM: 'medium',
  STRONG: 'strong',
} as const;

export type PasswordStrength = (typeof PasswordStrength)[keyof typeof PasswordStrength];

export const PasswordIssue = {
  EMPTY: 'EMPTY_PASSWORD',
  WRONG_LENGTH: 'WRONG_PASSWORD_LENGTH',
  TOO_SIMPLE: 'PASSWORD_TOO_SIMPLE',
  NOT_MATCH: 'NOT_MATCH_CONFIRM_PASSWORD',
  SAME_AS_CURRENT: 'EQUAL_CHANGE_PASSWORD',
} as const;

export type PasswordIssue = (typeof PasswordIssue)[keyof typeof PasswordIssue];

// Same wording as the extension's PasswordValidationError messages.
export const PASSWORD_ISSUE_MESSAGE: Record<PasswordIssue, string> = {
  EMPTY_PASSWORD: 'Password is empty',
  WRONG_PASSWORD_LENGTH: `Password must be ${PASSWORD_MIN_LENGTH}~${PASSWORD_MAX_LENGTH} characters`,
  PASSWORD_TOO_SIMPLE: 'Password is too simple.',
  NOT_MATCH_CONFIRM_PASSWORD: 'Passwords do not match',
  EQUAL_CHANGE_PASSWORD: 'You can’t use your current password',
};

// The first part of the shared rule a password breaks.
const findRuleIssue = (password: string): PasswordIssue | null => {
  if (!password) {
    return PasswordIssue.EMPTY;
  }

  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return PasswordIssue.WRONG_LENGTH;
  }

  return zxcvbn(password).score < MIN_VALID_SCORE ? PasswordIssue.TOO_SIMPLE : null;
};

// `strong` is above the minimum score. A rejected password is never labeled anything but weak.
const rate = (password: string): { score: number; valid: boolean; strong: boolean } => {
  const { score } = zxcvbn(password);
  const valid = password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH && score >= MIN_VALID_SCORE;

  return { score, valid, strong: valid && score > MIN_VALID_SCORE };
};

export interface PasswordEvaluation {
  score: number;
  strength: PasswordStrength;
  valid: boolean;
}

export const evaluatePassword = (password: string): PasswordEvaluation => {
  const { score, valid, strong } = rate(password);
  const strength = !valid ? PasswordStrength.WEAK : strong ? PasswordStrength.STRONG : PasswordStrength.MEDIUM;

  return { score, strength, valid };
};

// First rule a new password breaks, or null when it may be used.
export const findPasswordIssue = (password: string, options: { confirm?: string; current?: string } = {}): PasswordIssue | null => {
  const issue = findRuleIssue(password);

  if (issue) {
    return issue;
  }

  if (options.current !== undefined && password === options.current) {
    return PasswordIssue.SAME_AS_CURRENT;
  }

  if (options.confirm !== undefined && password !== options.confirm) {
    return PasswordIssue.NOT_MATCH;
  }

  return null;
};

export const BackupPasswordStrength = {
  WEAK: 'weak',
  GOOD: 'good',
  STRONG: 'strong',
} as const;

export type BackupPasswordStrength = (typeof BackupPasswordStrength)[keyof typeof BackupPasswordStrength];

export interface BackupPasswordEvaluation {
  score: number;
  strength: BackupPasswordStrength;
  valid: boolean;
}

export const BACKUP_PASSWORD_ISSUE_MESSAGE: Record<PasswordIssue, string> = {
  ...PASSWORD_ISSUE_MESSAGE,
  WRONG_PASSWORD_LENGTH: `Backup password must be ${PASSWORD_MIN_LENGTH}~${PASSWORD_MAX_LENGTH} characters`,
  PASSWORD_TOO_SIMPLE: 'Backup password is too easy to guess. Add more unrelated words or characters.',
};

export const evaluateBackupPassword = (password: string): BackupPasswordEvaluation => {
  const { score, valid, strong } = rate(password);
  const strength = !valid ? BackupPasswordStrength.WEAK : strong ? BackupPasswordStrength.STRONG : BackupPasswordStrength.GOOD;

  return { score, strength, valid };
};

export const findBackupPasswordIssue = (password: string, options: { confirm?: string } = {}): PasswordIssue | null => {
  const issue = findRuleIssue(password);

  if (issue) {
    return issue;
  }

  if (options.confirm !== undefined && password !== options.confirm) {
    return PasswordIssue.NOT_MATCH;
  }

  return null;
};
