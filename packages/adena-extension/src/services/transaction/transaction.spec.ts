import type { GnoProvider } from '@common/provider/gno/gno-provider';
import { Account, Document, LedgerAccount, LedgerKeyring, Wallet } from 'adena-module';

import type { WalletService } from '..';
import { TransactionService } from './transaction';

const makeDocument = (): Document => ({
  msgs: [],
  fee: {
    gas: '1000000',
    amount: [{ denom: 'ugnot', amount: '5000000' }],
  },
  memo: '',
  chain_id: 'test-13',
  account_number: '1',
  sequence: '2',
});

describe('TransactionService', () => {
  it('refreshes account number and sequence before signing', async () => {
    const provider = {
      getAccountInfo: vi.fn(async () => ({
        address: 'g1master',
        coins: '10000000ugnot',
        chainId: 'test-13',
        status: 'ACTIVE',
        publicKey: null,
        accountNumber: '9',
        sequence: '3',
      })),
    } as unknown as GnoProvider;
    const service = new TransactionService({} as WalletService, provider);
    const wallet = {
      signByAccountId: vi.fn(async () => ({
        signed: { signatures: [] },
        signature: [],
      })),
    } as unknown as Wallet;
    const account = {
      id: 'account-1',
      type: 'PRIVATE_KEY',
      getAddress: vi.fn(async () => 'g1master'),
    } as unknown as Account;

    const { sequence } = await service.createTransaction(wallet, account, makeDocument());

    expect(sequence).toBe('3');
    expect(wallet.signByAccountId).toHaveBeenCalledWith(
      provider,
      'account-1',
      expect.objectContaining({
        account_number: '9',
        sequence: '3',
      }),
    );
  });

  it('tells the sequence a device signed with, not the one of the document', async () => {
    const provider = {
      getAccountInfo: async () => ({ status: 'ACTIVE', accountNumber: '9', sequence: '3' }),
    } as unknown as GnoProvider;
    const sign = vi.fn(async () => ({ signed: { signatures: [] }, signature: [] }));
    vi.spyOn(LedgerKeyring, 'fromLedger').mockResolvedValue({ assertPublicKey: vi.fn(), sign } as unknown as LedgerKeyring);
    const account = { id: 'account-1', type: 'LEDGER', getAddress: async () => 'g1master' } as unknown as LedgerAccount;
    const service = new TransactionService({} as WalletService, provider);

    const { sequence } = await service.createTransactionWithLedger({} as never, account, makeDocument());

    expect(sequence).toBe('3');
    expect(sign).toHaveBeenCalledWith(provider, expect.objectContaining({ sequence: '3' }), undefined);
    vi.restoreAllMocks();
  });
});
