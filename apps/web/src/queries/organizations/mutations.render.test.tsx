import "@/components/test-support";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";

import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const remove = mock(async () => {
  throw new Error("Unexpected deletion");
});
await mock.module("@/api/auth/client", () => ({
  authClient: { organization: { delete: remove } },
}));
const { useDeleteOrganization } = await import("./mutations");

test("an offline workspace deletion cannot run after the owner leaves settings and reconnects", async () => {
  const client = new QueryClient();
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  const view = renderHook(() => useDeleteOrganization("workspace"), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    act(() => view.result.current.mutate());
    await waitFor(() =>
      expect(view.result.current.error?.message).toBe("Reconnect to delete this workspace."),
    );
    view.unmount();
    onlineManager.setOnline(true);
    await client.resumePausedMutations();
    expect(remove).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});
