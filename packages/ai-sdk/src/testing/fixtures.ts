import { StoredToken, TokenStore } from '../auth/wallet-auth';
import { WalletIdentity } from '../identity';

export const NOW = Date.parse('2026-12-22T10:00:00Z');
export const ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
export const OWNER = `g1${'q'.repeat(38)}`;
export const OTHER = `g1${'p'.repeat(38)}`;
export const identity: WalletIdentity = { chainId: 'onyx-1', owner: OWNER, signer: OWNER };

export const sendMessage = {
  type: '/bank.MsgSend',
  value: { from_address: OWNER, to_address: OTHER, amount: '1000000ugnot' },
};
export const callMessage = {
  type: '/vm.m_call',
  value: {
    caller: OWNER,
    pkg_path: 'gno.land/r/demo/counter',
    func: 'Increment',
    args: ['1'],
    send: '',
    max_deposit: '',
  },
};
// As built by the service's `prepare_transaction` tool.
export const artifact = {
  id: '0123456789abcdef0123456789abcdef',
  kind: 'unsigned_transaction',
  chain_id: 'onyx-1',
  from_address: OWNER,
  expires_at: '2026-12-22T10:05:00.123456Z',
  messages: [sendMessage, callMessage],
  card_summary: ['onyx-1', OWNER, `1000000ugnot → ${OTHER}`, 'gno.land/r/demo/counter.Increment("1"); send=0'],
};
export const toolMessage = {
  type: 'tool',
  name: 'prepare_transaction',
  status: 'success',
  id: 'tool-1',
  content: '{}',
  artifact,
};

// Added by the service only when the proposal creates a DCA order.
export const storageDeposit = { status: 'simulated', gross_ugnot: '1250000', requires_wallet_recheck: true };

export class MemoryTokenStore implements TokenStore {
  public readonly tokens = new Map<string, StoredToken>();

  public async get(key: string): Promise<StoredToken | null> {
    return this.tokens.get(key) ?? null;
  }

  public async set(key: string, token: StoredToken): Promise<void> {
    this.tokens.set(key, token);
  }

  public async delete(key: string): Promise<void> {
    this.tokens.delete(key);
  }

  private readonly queues = new Map<string, Promise<unknown>>();

  public exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.queues.get(key) ?? Promise.resolve()).then(task);
    this.queues.set(key, next.catch(() => undefined));
    return next;
  }
}

export const challengeFor = (signer: string, chainId = 'onyx-1'): Record<string, unknown> => ({
  signer,
  chain_id: chainId,
  challenge_id: 'challenge',
  origin: ORIGIN,
  data: `Sign in to Onbloc AI Service at ${ORIGIN}. Nonce: 00`,
  purpose: 'auth/SignIn',
  expires_in: 300,
});

export const sse = (event: string, data: unknown, sequence?: number): string =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n${sequence === undefined ? '' : `id: run-1_event_${sequence}\n`}\n`;
