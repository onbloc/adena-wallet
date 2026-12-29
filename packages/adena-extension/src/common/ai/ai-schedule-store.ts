import { decryptXChacha20, encryptXChacha20 } from 'adena-module';

import type { AiSchedule, AiScheduleTerms } from './ai-schedule';

export const AI_SCHEDULE_STORAGE_KEY = 'ADENA_AI_SCHEDULES';
/** Session keys, encrypted with the wallet password: a locked wallet cannot sign. */
export const AI_SCHEDULE_SECRETS_STORAGE_KEY = 'ADENA_AI_SCHEDULE_SECRETS';

const LOCK = 'adena-ai-schedules';
const SECRET_KIND = 'ai-schedule';

export interface ScheduleVaultKey {
  password: string;
  salt: Uint8Array;
}

export interface ScheduleSecret {
  id: string;
  /** Hex. */
  privateKey: string;
  /** Sealed too, so a changed record cannot change what is signed. */
  terms: AiScheduleTerms;
}

type SealedSecret = Awaited<ReturnType<typeof encryptXChacha20>>;

export interface ScheduleState {
  schedules: AiSchedule[];
  secrets: Record<string, SealedSecret>;
}

let queue: Promise<unknown> = Promise.resolve();

/** One writer at a time, across the background and every page. */
const withLock = <T>(task: () => Promise<T>): Promise<T> => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  const run = queue.then(() => (locks ? locks.request(LOCK, task) : task())) as Promise<T>;
  queue = run.catch(() => undefined);
  return run;
};

const read = async (): Promise<ScheduleState> => {
  const values = await chrome.storage.local.get([AI_SCHEDULE_STORAGE_KEY, AI_SCHEDULE_SECRETS_STORAGE_KEY]);
  const schedules = values[AI_SCHEDULE_STORAGE_KEY];
  return {
    schedules: Array.isArray(schedules) ? schedules as AiSchedule[] : [],
    secrets: (values[AI_SCHEDULE_SECRETS_STORAGE_KEY] ?? {}) as ScheduleState['secrets'],
  };
};

export const readSchedules = async (): Promise<AiSchedule[]> => (await read()).schedules;

/** Returns false when `next` returned null, which leaves everything as it is. */
export const updateSchedules = (
  next: (state: ScheduleState) => ScheduleState | null | Promise<ScheduleState | null>,
): Promise<boolean> =>
  withLock(async () => {
    const state = await next(await read());
    if (!state) return false;
    await chrome.storage.local.set({
      [AI_SCHEDULE_STORAGE_KEY]: state.schedules,
      [AI_SCHEDULE_SECRETS_STORAGE_KEY]: state.secrets,
    });
    return true;
  });

export const clearSchedules = (): Promise<void> =>
  withLock(() => chrome.storage.local.remove([AI_SCHEDULE_STORAGE_KEY, AI_SCHEDULE_SECRETS_STORAGE_KEY]));

export const sealSecret = (secret: ScheduleSecret, { password, salt }: ScheduleVaultKey): Promise<SealedSecret> =>
  encryptXChacha20(JSON.stringify({ ...secret, kind: SECRET_KIND }), password, salt);

const open = async (
  sealed: SealedSecret | undefined,
  id: string,
  { password, salt }: ScheduleVaultKey,
): Promise<ScheduleSecret | null> => {
  if (!sealed) return null;
  try {
    const { kind, ...secret } = JSON.parse(await decryptXChacha20(sealed, password, salt)) as ScheduleSecret & { kind: string };
    return kind === SECRET_KIND && secret.id === id ? secret : null;
  }
  catch {
    return null;
  }
};

export const openSecret = async (id: string, key: ScheduleVaultKey): Promise<ScheduleSecret | null> =>
  open((await read()).secrets[id], id, key);

/** When the keys cannot be moved to a new password. Their schedules end as `key_lost`. */
export const dropScheduleSecrets = (): Promise<void> =>
  withLock(() => chrome.storage.local.remove(AI_SCHEDULE_SECRETS_STORAGE_KEY));

/** For a new password. A key that does not open is dropped, which ends its schedule. */
export const reencryptSchedules = async (previous: ScheduleVaultKey | null, next: ScheduleVaultKey): Promise<void> => {
  await updateSchedules(async ({ schedules, secrets }) => {
    if (Object.keys(secrets).length === 0) return null;
    const sealed: ScheduleState['secrets'] = {};
    for (const id of Object.keys(secrets)) {
      const secret = (previous && await open(secrets[id], id, previous))
        // Made between the change of the password and this.
        ?? await open(secrets[id], id, next);
      if (secret) sealed[id] = await sealSecret(secret, next);
    }
    return { schedules, secrets: sealed };
  });
};

export const watchSchedules = (listener: () => void): (() => void) => {
  const onChanged = (changes: Record<string, unknown>, area: string): void => {
    if (area === 'local' && AI_SCHEDULE_STORAGE_KEY in changes) listener();
  };
  chrome.storage.onChanged.addListener(onChanged);
  return () => chrome.storage.onChanged.removeListener(onChanged);
};
