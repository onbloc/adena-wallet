import { FEATURES } from '../config/features';

// The step after the wallet is created or imported; the push opt-in is skipped while push is off.
export const AFTER_WALLET_SETUP = FEATURES.pushNotifications ? 'PushNotifications' : 'ProtectWallet';
