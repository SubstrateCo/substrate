import "@/components/test-support";
import type { ReactElement } from "react";

import { act, renderHook } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";

const { usePersistentToast } = await import("./use-persistent-toast");

interface ToastProps {
  content: ReactElement | null;
}

interface DismissalState {
  dismissedBy: string | null;
}

test("replaced, hidden and unmounted toast callbacks do not dismiss current content", () => {
  const custom = spyOn(toast, "custom").mockReturnValue("notice");
  const dismiss = spyOn(toast, "dismiss").mockReturnValue("notice");
  const onDismiss = mock(() => {});
  const initialProps: ToastProps = { content: <span>First</span> };
  const view = renderHook(
    ({ content }: ToastProps) => usePersistentToast("notice", content, onDismiss),
    { initialProps },
  );
  try {
    const first = custom.mock.calls[0]![1]!;
    expect(first.duration).toBe(Number.POSITIVE_INFINITY);
    view.rerender({ content: <span>Replacement</span> });
    const replacement = custom.mock.calls[1]![1]!;
    act(() => first.onDismiss?.({ id: "notice" }));
    expect(onDismiss).not.toHaveBeenCalled();

    view.rerender({ content: null });
    expect(dismiss).toHaveBeenCalledWith("notice");
    act(() => replacement.onDismiss?.({ id: "notice" }));
    expect(onDismiss).not.toHaveBeenCalled();

    view.rerender({ content: <span>After hiding</span> });
    const last = custom.mock.calls[2]![1]!;
    dismiss.mockClear();
    view.unmount();
    expect(dismiss).toHaveBeenCalledWith("notice");
    act(() => last.onDismiss?.({ id: "notice" }));
    expect(onDismiss).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    custom.mockRestore();
    dismiss.mockRestore();
  }
});

test("the current toast dismissal uses the latest handler without replacing the toast", () => {
  const custom = spyOn(toast, "custom").mockReturnValue("notice");
  const dismiss = spyOn(toast, "dismiss").mockReturnValue("notice");
  const state: DismissalState = { dismissedBy: null };
  const first = mock(() => {
    state.dismissedBy = "first";
  });
  const latest = mock(() => {
    state.dismissedBy = "latest";
  });
  const content = <span>Notice</span>;
  const view = renderHook(({ onDismiss }) => usePersistentToast("notice", content, onDismiss), {
    initialProps: { onDismiss: first },
  });
  try {
    view.rerender({ onDismiss: latest });
    expect(custom).toHaveBeenCalledTimes(1);
    expect(custom.mock.calls[0]![0]!("notice")).toBe(content);
    const options = custom.mock.calls[0]![1]!;
    expect(options.id).toBe("notice");
    expect(state.dismissedBy).toBeNull();
    act(() => options.onDismiss?.({ id: "notice" }));
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
    expect(state.dismissedBy).toBe("latest");
  } finally {
    view.unmount();
    custom.mockRestore();
    dismiss.mockRestore();
  }
});
