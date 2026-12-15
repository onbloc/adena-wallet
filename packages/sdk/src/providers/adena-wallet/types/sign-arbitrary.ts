import { SignedArbitraryData } from '../../../core/types/arbitrary.types';
import { AdenaResponse } from '.';

enum SignArbitraryResponseType {
  SIGN_ARBITRARY = 'SIGN_ARBITRARY',
}

export type SignArbitraryParams = {
  signer: string;
  /**
   * Text, not bytes: the wallet displays it and `Uint8Array` does not survive
   * the JSON boundary to the extension
   */
  data: string;
  /** Use of the proof; the extension binds the page's origin itself */
  purpose: string;
};

export type SignArbitraryResponse = AdenaResponse<SignArbitraryResponseType, SignedArbitraryData>;

/**
 * Signs `data` as a gno sign-data document bound to the connected network's
 * chain id, the page's origin and `purpose`. Absent on extensions that
 * predate the feature.
 */
export type AdenaSignArbitrary = (params: SignArbitraryParams) => Promise<SignArbitraryResponse>;
