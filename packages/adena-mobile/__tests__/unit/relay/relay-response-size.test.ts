import { toBase64 } from '@cosmjs/encoding';
import { Tx } from '@gnolang/tm2-js-client';

import { DappMethod, DappTransactionRequest } from '../../../src/domain/dapp';
import { RELAY_MAX_MESSAGE_CHARS, sealedRelayLength, sealRelayMessage } from '../../../src/relay/relay-crypto';
import { parseGnoMessages } from '../../../src/repositories/chain/gno/gno-message-parser';
import { buildGnoTxSignature, buildUnsignedGnoTx } from '../../../src/repositories/chain/gno/gno-tx-encoder';
import { signedResponseFits } from '../../../src/services/relay.service';
import { randomBytes } from '../../../src/utils/id';

const CALLER = 'g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5';
const addpkg = (body: string) => [{
  type: '/vm.m_addpkg', value: { creator: CALLER, package: { name: 'main', path: 'gno.land/r/demo/x', files: [{ name: 'a.gno', body }] } },
}];

// Round trip through the real gno encoder: a request signedResponseFits accepts gets an answer within the relay cap.
describe('signedResponseFits', () => {
  const ID = 'r'.repeat(64);
  const MAX_FEE = { gasWanted: '9223372036854775807', gasFee: '9223372036854775807ugnot' };
  const request = (messages: unknown[]) =>
    ({ requestId: ID, method: DappMethod.SIGN_TRANSACTION, chainId: 'test', messages, memo: '' }) as unknown as DappTransactionRequest;
  // The answer the wallet sends once the transaction is signed with the real encoder.
  const signedAnswer = (messages: unknown[]) => {
    const tx = buildUnsignedGnoTx(parseGnoMessages(messages, CALLER), MAX_FEE, '');
    const signed = { ...tx, signatures: [buildGnoTxSignature(new Uint8Array(33).fill(2), new Uint8Array(64).fill(1))] };

    return { type: 'response', id: ID, response: { requestId: ID, status: 'success', data: { signedTx: toBase64(Tx.encode(signed).finish()), address: CALLER } } };
  };
  const largest = (build: (size: number) => unknown[]): number => {
    let low = 0;
    let high = 100_000;

    while (low < high) {
      const middle = Math.ceil((low + high) / 2);

      if (signedResponseFits(request(build(middle)))) {
        low = middle;
      }
      else {
        high = middle - 1;
      }
    }

    return low;
  };

  it.each<[string, (size: number) => unknown[]]>([
    ['one source file', size => addpkg('x'.repeat(size))],
    ['multi-byte source', size => addpkg('한'.repeat(size))],
    ['16 calls of 64 arguments each', size => Array.from({ length: 16 }, () => ({
      type: '/vm.m_call', value: { caller: CALLER, pkg_path: 'gno.land/r/demo/x', func: 'Do', args: Array.from({ length: 64 }, () => 'x'.repeat(size)) },
    }))],
    ['a run whose source JSON escapes', size => [{
      type: '/vm.m_run', value: { caller: CALLER, package: { name: 'main', path: '', files: [{ name: 'a.gno', body: '"\\\n'.repeat(size) }] } },
    }]],
  ])('accepts %s only up to a size whose signed answer still fits', (_, build) => {
    const size = largest(build);
    const answer = signedAnswer(build(size));

    expect(size).toBeGreaterThan(0);
    expect(sealRelayMessage(randomBytes(32), answer)).toHaveLength(sealedRelayLength(answer));
    expect(sealedRelayLength(answer)).toBeLessThanOrEqual(RELAY_MAX_MESSAGE_CHARS);
    expect(signedResponseFits(request(build(size + 1)))).toBe(false);
  });
});
