import { SignedArbitraryData } from '../arbitrary.types';
import { WalletResponse } from '../wallet.types';

export interface SignArbitraryOptions {
  /** Address expected to sign; the wallet refuses with ACCOUNT_MISMATCH otherwise */
  signer: string;
  /** Text shown to the user and signed as-is: no control character but the line feed */
  data: string;
  /**
   * Use of the proof, as the service names it (e.g. `auth/SignIn`): 1 to 64
   * ASCII letters, digits, `.`, `_`, `/` or `-`. The origin is not an option:
   * the wallet takes it from the requesting page.
   */
  purpose: string;
}

export type SignArbitraryResponse = WalletResponse<SignedArbitraryData>;
