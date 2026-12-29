import { CancelledError } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { act, renderHook } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/api/external-assistants/oauth-requests", () => ({
  disconnectExternalAssistant: async () => {},
}));
const { useDisconnectExternalAssistant } = await import("./mutations");
const { queryKeys } = await import("@/queries/keys");

test("a catalog read started before disconnect cannot restore the sign-in", async () => {
  const { Providers, client } = await appProviders();
  const queryKey = queryKeys.agents("user");
  const catalog = {
    agents: [{ id: "a", kind: "external", connection: { connectedAt: "2026-01-01T00:00:00Z" } }],
  };
  client.setQueryData(queryKey, catalog);
  const view = renderHook(() => useDisconnectExternalAssistant("user"), { wrapper: Providers });
  const stale = Promise.withResolvers<typeof catalog>();
  const queryFn = () => stale.promise;
  const read = client.query({ queryKey, queryFn }).catch((error) => {
    if (!(error instanceof CancelledError)) throw error;
  });
  await act(async () => {
    await view.result.current.mutateAsync("a");
    stale.resolve(catalog);
    await read;
  });
  expect(client.getQueryData(queryKey)).toMatchObject({
    agents: [{ id: "a", connection: { connectedAt: null } }],
  });
  view.unmount();
  client.clear();
});
