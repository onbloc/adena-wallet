import { runExclusive } from '@common/utils/web-lock';

/** Stores one connection record and returns how to undo it. */
export type EstablishWrite = () => Promise<() => Promise<unknown>>;

/**
 * Runs one Connect request's writes for a site. Requests for the same site run
 * one at a time, so every undo restores state that an earlier request already
 * committed or reverted, never a record of a request that is still pending.
 *
 * `requestEnded` is asked whether the request ended (e.g. it was replaced or
 * the side panel lost its connection) once the lock is held, before any write,
 * and after each write. A request that ended while waiting writes nothing; one
 * that ends during a write, or whose write fails, has its writes undone in
 * reverse order. Once every write is done, `reserve` must confirm the request
 * may be answered (e.g. the background agreed to hold it); if not, the writes
 * are undone too. Returns true when every write was kept.
 */
export const runEstablishTransaction = (
  site: string,
  writes: EstablishWrite[],
  requestEnded: () => boolean,
  reserve: () => Promise<boolean> = async () => true,
): Promise<boolean> =>
  runExclusive(`adena-establish:${site}`, async () => {
    // The request may have ended while waiting for an earlier request's turn.
    if (requestEnded()) {
      return false;
    }
    const undos: Array<() => Promise<unknown>> = [];
    // One at a time, newest first: a later write may have replaced an earlier
    // one (same chain group), so each undo must see the previous one applied.
    const rollback = async (): Promise<void> => {
      for (const undo of [...undos].reverse()) {
        await undo().catch(() => undefined);
      }
    };
    try {
      for (const write of writes) {
        undos.push(await write());
        if (requestEnded()) {
          await rollback();
          return false;
        }
      }
      if (!(await reserve())) {
        await rollback();
        return false;
      }
      return true;
    }
    catch (error) {
      await rollback();
      throw error;
    }
  });
