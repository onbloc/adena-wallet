import type { AiSchedule } from '@common/ai/ai-schedule';
import { buildRun, checkTrigger, ScheduleRunError } from '@common/ai/schedule-run';
import { GnoProvider, SimulationRefusedError } from '@common/provider/gno/gno-provider';
import { TransactionService } from '@services/transaction';
import type { WalletService } from '@services/wallet';
import { fromHex, publicKeyToAddress, SessionAccount, SessionKeyring, toHex } from 'adena-module';

import type { ScheduleChain } from './ai-schedules';
import { lookupTransaction } from './lookup-transaction';

const TIMEOUT_MS = 15_000;

/** The provider waits for ever, which would hold up every other schedule. */
const withTimeout = async <T>(task: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The node did not answer in time')), TIMEOUT_MS);
  });
  return Promise.race([task, timeout]).finally(() => clearTimeout(timer));
};

const providerOf = ({ rpcUrl, chainId, fallbackRpcUrl }: AiSchedule): GnoProvider =>
  new GnoProvider(rpcUrl, chainId, fallbackRpcUrl);

/** Anything but a refusal is the connection, which is tried again. */
const refusalOf = (error: unknown): ScheduleRunError | null =>
  error instanceof SimulationRefusedError
    ? new ScheduleRunError(/Insufficient(Funds|Coins)/.test(error.message) ? 'insufficient_funds' : 'rejected')
    : null;

const readSequence = async (provider: GnoProvider, owner: string, sessionAddress: string): Promise<number | null> => {
  const session = await withTimeout(provider.getSession(owner, sessionAddress));
  return session ? Number(session.BaseSessionAccount.BaseAccount.sequence) : null;
};

export const createScheduleChain = (walletService: WalletService): ScheduleChain => ({
  createKey: async () => {
    // The master address joins it when it signs.
    const { privateKey, publicKey } = await SessionKeyring.generate('-');
    return {
      privateKey: toHex(privateKey),
      publicKey: toHex(publicKey),
      address: await publicKeyToAddress(publicKey, 'g'),
    };
  },

  sequence: schedule => readSequence(providerOf(schedule), schedule.owner, schedule.sessionAddress),

  accountSequence: schedule => withTimeout(providerOf(schedule).getAccountSequence(schedule.owner)),

  sessions: schedule => withTimeout(providerOf(schedule).getSessionAddresses(schedule.owner)),

  check: ({ trigger }, now) => checkTrigger(trigger, now),

  sign: async (schedule, { privateKey, terms }, { sequence, now, isUnlocked, maySimulate }) => {
    const provider = providerOf(schedule);
    const messages = await withTimeout(buildRun(provider, terms, now));
    if (await readSequence(provider, terms.owner, schedule.sessionAddress) === null) {
      throw new ScheduleRunError('session_missing');
    }
    const keyring = new SessionKeyring({
      type: 'SESSION',
      privateKey: Array.from(fromHex(privateKey)),
      publicKey: Array.from(fromHex(schedule.sessionPublicKey)),
      masterAddress: terms.owner,
    });
    try {
      const account = SessionAccount.createBy(keyring, 'Schedule', {
        masterAddress: terms.owner,
        chainId: terms.chainId,
        status: 'ACTIVE',
      });
      const service = new TransactionService(walletService, provider);
      const document = await withTimeout(service.createDocument(
        account, terms.chainId, messages, 'g', terms.gasWanted, terms.gasFee,
      ));
      // Another one means a run got on chain meanwhile, or that the node is behind.
      if (document.sequence !== String(sequence)) throw new Error('The session has another sequence');
      if (!(await isUnlocked())) throw new Error('The wallet was locked');
      const { signed } = await keyring.sign(provider, document);
      // The node gets the signed run here, so it could send it on.
      await withTimeout(provider.simulateTx(signed, maySimulate)).catch((error) => {
        throw refusalOf(error) ?? error;
      });
      return { hash: service.createHash(signed), tx: service.encodeTransaction(signed) };
    }
    finally {
      keyring.destroy();
    }
  },

  broadcast: async (schedule, tx, maySend) => {
    await withTimeout(providerOf(schedule).sendTransactionSync(tx, maySend));
  },

  lookup: async ({ rpcUrl, fallbackRpcUrl }, hash) => {
    const urls = [rpcUrl, ...(fallbackRpcUrl ? [fallbackRpcUrl] : [])];
    const results = await Promise.all(urls.map(url => lookupTransaction(url, hash).catch(() => null)));
    const found = results.find(result => result === 'confirmed' || result === 'failed')
      ?? results.find(result => result !== null);
    if (!found) throw new Error('No node answered');
    return found;
  },
});
