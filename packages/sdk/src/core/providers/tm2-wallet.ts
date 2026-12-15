import { Wallet as TM2Wallet } from '@gnolang/tm2-js-client';

import { GetNetworkResponse } from '../types/methods';
import { GetSocialUserProfileResponse } from '../types/methods/get-social-user-profile.types';
import { WalletProvider } from './wallet';

export interface TM2WalletProvider extends WalletProvider {
  connect(): Promise<boolean>;

  disconnect(): Promise<boolean>;

  getWallet(): TM2Wallet | null;

  getNetwork(): Promise<GetNetworkResponse>;

  getSocialUserProfile(): Promise<GetSocialUserProfileResponse>;
}
