import { runExclusive } from './web-lock';

/**
 * Held while the password changes, and by writes that read the session password and
 * then store data under it, so that none of them stores under the replaced one.
 */
export const withPasswordLock = <T>(task: () => Promise<T>): Promise<T> =>
  runExclusive('adena-password-change', task);
