import { vi } from "vitest";

/** Give the editor frame a measured width: happy-dom lays nothing out, which reads as narrow. */
export const stubFrame = (width: number): void => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    width,
    height: 900,
    top: 0,
    right: width,
    bottom: 900,
    left: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
};
