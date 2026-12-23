// Readings come from one clock. One that went backwards also locks.
export const shouldAutoLock = (since: number, now: number, windowMs: number): boolean => {
  const elapsed = now - since;

  return elapsed < 0 || elapsed >= windowMs;
};
