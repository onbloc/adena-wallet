// Stands in for the NativeAdenaScreenshot module: `take` is the user pressing the screenshot buttons.
export const fakeScreenshot = () => {
  const listeners = new Set<() => void>();

  return {
    listeners,
    take: (): void => listeners.forEach(listener => listener()),
    onScreenshot: (listener: () => void) => {
      listeners.add(listener);
      return { remove: (): boolean => listeners.delete(listener) };
    },
  };
};
