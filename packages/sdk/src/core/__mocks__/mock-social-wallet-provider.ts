import { GnoSocialWalletProvider } from '../../providers';
import { WalletResponseSuccessType } from '../types';
import { GetSocialUserProfileResponse } from '../types/methods/get-social-user-profile.types';
import { makeResponseMessage } from '../utils';

// Mock social user profile response
export const getSocialUserProfileSuccessMock: GetSocialUserProfileResponse = {
  email: 'test@example.com',
  name: 'Test User',
  profileImage: 'https://example.com/profile.jpg',
  authConnection: 'google',
  authConnectionId: 'test-auth-connection-id',
  groupedAuthConnectionId: 'test-grouped-auth-connection-id',
  userId: 'test-user-id',
  idToken: 'test-id-token',
  oAuthIdToken: 'test-oauth-id-token',
  oAuthAccessToken: 'test-oauth-access-token',
};

// Create mock instance
const mockSocialWalletProvider = Object.create(GnoSocialWalletProvider.prototype);

// Add mock implementations
Object.assign(mockSocialWalletProvider, {
  isConnected: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS)),
  addEstablish: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.CONNECTION_SUCCESS)),
  getAccount: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.GET_ACCOUNT_SUCCESS)),
  getNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.GET_NETWORK_SUCCESS)),
  switchNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SWITCH_NETWORK_SUCCESS)),
  addNetwork: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.ADD_NETWORK_SUCCESS)),
  signTransaction: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SIGN_SUCCESS)),
  broadcastTransaction: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.TRANSACTION_SUCCESS)),
  signArbitrary: vi.fn().mockResolvedValue(makeResponseMessage(WalletResponseSuccessType.SIGN_ARBITRARY_SUCCESS)),
  onChangeAccount: vi.fn().mockImplementation(() => {
    return;
  }),
  onChangeNetwork: vi.fn().mockImplementation(() => {
    return;
  }),
  connect: vi.fn().mockResolvedValue(true),
  disconnect: vi.fn().mockResolvedValue(true),
  getWallet: vi.fn().mockReturnValue(null),
  setNetworks: vi.fn(),
  getSocialUserProfile: vi.fn().mockResolvedValue(getSocialUserProfileSuccessMock),
});

export { mockSocialWalletProvider };

export const getSocialUserProfileFailureMock = new Error('Failed to get social user profile');
export const getSocialUserProfileNotInitializedMock = new Error('Not initialized web3 provider.');
