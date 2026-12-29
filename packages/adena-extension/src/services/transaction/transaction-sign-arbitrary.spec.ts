import { rawSecp256k1PubkeyToRawAddress } from '@cosmjs/amino';
import { toBech32 } from '@cosmjs/encoding';

import { TransactionService } from './transaction';

// The generator point, a valid compressed secp256k1 key.
const PUBLIC_KEY = Uint8Array.from(
  Buffer.from('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798', 'hex'),
);

describe('signArbitraryDocWithLedger', () => {
  const content = {
    chainId: 'onyx-1',
    signer: toBech32('g', rawSecp256k1PubkeyToRawAddress(PUBLIC_KEY)),
    data: 'nonce',
    origin: 'chrome-extension://adena',
    purpose: 'auth/SignIn',
  };
  const account = { publicKey: PUBLIC_KEY, derivationPath: 0 };

  const setup = (): { service: TransactionService; steps: string[]; connector: never } => {
    const steps: string[] = [];
    const connector = {
      getPubkey: async (): Promise<Uint8Array> => {
        steps.push('public key');
        return PUBLIC_KEY;
      },
      sign: async (): Promise<Uint8Array> => {
        steps.push('signature');
        return new Uint8Array(64);
      },
    };
    const service = new TransactionService({} as never, {} as never, {} as never, {} as never);
    return { service, steps, connector: connector as never };
  };

  it('runs the check between reading the key and asking for the signature', async () => {
    const { service, steps, connector } = setup();
    await service.signArbitraryDocWithLedger(connector, account as never, content, async () => {
      steps.push('check');
    });
    expect(steps).toEqual(['public key', 'check', 'signature']);
  });

  it('asks for no signature once the check fails', async () => {
    const { service, steps, connector } = setup();
    const signing = service.signArbitraryDocWithLedger(connector, account as never, content, async () => {
      throw new Error('left');
    });
    await expect(signing).rejects.toThrow('left');
    expect(steps).toEqual(['public key']);
  });
});
