export class TimeoutError extends Error {}

export const withTimeout = async <T>(task: Promise<T>, milliseconds: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError('Timed out')), milliseconds);
      }),
    ]);
  }
  finally {
    clearTimeout(timer);
  }
};
