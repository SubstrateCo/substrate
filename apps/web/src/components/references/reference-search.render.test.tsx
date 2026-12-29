import { appProviders } from "@/components/test-support";
import { renderHook, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const search = mock(async ({ data }: { data: { conversationId: string } }) => [
  { id: data.conversationId },
]);
await mock.module("@/api/context/search", () => ({ searchContext: search }));
const { AppsContext } = await import("@/components/workspace/apps/organization-apps-context");
const { usePrefetchReferences } = await import("./reference-search");

test("reference prefetch retries failed reads and follows the current conversation", async () => {
  const { Providers, client } = await appProviders({
    scope: { userId: "user", organizationId: "org" },
  });
  const apps = {
    ready: true,
    enabled: () => true,
    entityEnabled: () => true,
    error: null,
    retry: () => {},
  };
  const hook = renderHook((id: string) => usePrefetchReferences(id), {
    initialProps: "first",
    wrapper: ({ children }) => (
      <Providers>
        <AppsContext value={apps}>{children}</AppsContext>
      </Providers>
    ),
  });
  const trigger = () =>
    hook.result.current({ key: "#", altKey: false, ctrlKey: false, metaKey: false });
  try {
    search.mockRejectedValueOnce(new Error("Offline"));
    trigger();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    trigger();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    hook.rerender("second");
    trigger();
    await waitFor(() =>
      expect(search.mock.calls.map(([request]) => request.data.conversationId)).toEqual([
        "first",
        "first",
        "second",
      ]),
    );
  } finally {
    hook.unmount();
    client.clear();
  }
});
