import "@/components/test-support";
import { StrictMode } from "react";

import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { useDisposeOnUnmount } = await import("./use-dispose-on-unmount");

test("StrictMode replay preserves the resource until the real unmount", async () => {
  const resource = { disposed: false };
  const dispose = mock((current: typeof resource) => {
    current.disposed = true;
  });
  const view = renderHook(() => useDisposeOnUnmount(resource, dispose), { wrapper: StrictMode });
  try {
    await act(async () => {
      await Promise.resolve();
    });
    expect(resource.disposed).toBe(false);
    expect(dispose).not.toHaveBeenCalled();

    view.unmount();
    expect(resource.disposed).toBe(false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(resource.disposed).toBe(true);
    expect(dispose.mock.calls).toEqual([[resource]]);
  } finally {
    view.unmount();
  }
});

test("a resource change fences stale cleanup and unmount disposes only the current resource", async () => {
  const original = { id: "original", disposed: false };
  const replacement = { id: "replacement", disposed: false };
  const dispose = mock((resource: typeof original) => {
    resource.disposed = true;
  });
  const view = renderHook(({ resource }) => useDisposeOnUnmount(resource, dispose), {
    wrapper: StrictMode,
    initialProps: { resource: original },
  });
  try {
    view.rerender({ resource: replacement });
    await act(async () => {
      await Promise.resolve();
    });
    expect(original.disposed).toBe(false);
    expect(replacement.disposed).toBe(false);
    expect(dispose).not.toHaveBeenCalled();

    view.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    expect(original.disposed).toBe(false);
    expect(replacement.disposed).toBe(true);
    expect(dispose.mock.calls).toEqual([[replacement]]);
  } finally {
    view.unmount();
  }
});
