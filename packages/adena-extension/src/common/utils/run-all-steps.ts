/** Runs every step in order, even after one fails, then throws the first failure. */
export const runAllSteps = async (steps: ReadonlyArray<() => unknown>): Promise<void> => {
  const failures: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    }
    catch (error) {
      console.warn(error);
      failures.push(error);
    }
  }
  if (failures.length > 0) throw failures[0];
};
