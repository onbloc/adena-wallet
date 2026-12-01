// The jest View mock never answers measureInWindow, so a PopoverMenu would never open; this anchors it at the origin.
export const anchorPopovers = (): void => {
  const { default: nativeMethods } = jest.requireActual<{ default: { measureInWindow: jest.Mock } }>('@react-native/jest-preset/jest/MockNativeMethods');

  nativeMethods.measureInWindow.mockImplementation((callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 0, 44, 44));
};
