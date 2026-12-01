type MeasureCallback = (x: number, y: number, width: number, height: number) => void;
type Fiber = { return: Fiber | null; stateNode?: { measureInWindow?: unknown } | null };

// The jest View mock never calls back from measureInWindow; anchored menus (PopoverMenu) wait for it to open.
export const stubMeasureInWindow = (element: unknown, frame = { x: 0, y: 100, width: 160, height: 200 }): void => {
  let fiber: Fiber | null = (element as { instance?: { unstable_fiber?: Fiber } }).instance?.unstable_fiber ?? null;

  while (fiber) {
    const node = fiber.stateNode;

    if (node && typeof node.measureInWindow === 'function') {
      node.measureInWindow = (callback: MeasureCallback): void => callback(frame.x, frame.y, frame.width, frame.height);
    }

    fiber = fiber.return;
  }
};
