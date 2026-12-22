import { AppError, AppErrorCode } from '../core/errors';

// Release builds never use cleartext HTTP; debug builds do, to reach local nodes.
export const isBlockedRpcUrl = (url: string): boolean => !__DEV__ && /^\s*http:/i.test(url);

export const assertSecureRpcUrl = (url: string): void => {
  if (isBlockedRpcUrl(url)) {
    throw new AppError(AppErrorCode.INVALID_REQUEST, 'RPC URL must use https');
  }
};
