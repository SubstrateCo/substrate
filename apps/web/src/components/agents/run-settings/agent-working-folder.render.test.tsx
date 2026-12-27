import type { AgentConfiguration } from "@substrate/contracts/agents";
import { ApiError } from "@substrate/contracts/http-result";

import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { syncDeviceHomes } from "@/api/device/runtime";
import {
  clearHarnessDeviceFixture,
  deviceA,
  installHarnessDeviceFixture,
} from "@/api/device/test-support";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const { AgentWorkingFolder } = await import("./agent-run-settings");
const { queryKeys } = await import("@/queries/keys");

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
});

test("a failed folder read can retry, retains cached paths on refresh failure, and hides denied data", async () => {
  let failure: Error | undefined = new Error("offline");
  const bridge = {
    synchronize: async () => ({ connected: true, organizationId: "org" }),
    scanConfiguration: async () => {
      if (failure) throw failure;
      return { workspace: "C:/work", skills: [], mcpServers: [] };
    },
    chooseWorkspace: mock(async () => null),
  };
  installHarnessDeviceFixture(bridge);
  syncDeviceHomes("user", new Map([["agent", deviceA]]));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // SAFETY: Working folder reads use only the agent ID and harness.
  const agent = { id: "agent", harness: "codex" } as AgentConfiguration;
  const view = render(
    <QueryClientProvider client={client}>
      <AgentWorkingFolder agent={agent} homeDevice={{ name: "Home", current: true }} />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  expect(view.getByRole("button", { name: "Choose folder" }).hasAttribute("disabled")).toBe(true);
  failure = undefined;
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(view.getByText("C:/work")).toBeDefined());
  expect(view.getByRole("button", { name: "Choose folder" }).hasAttribute("disabled")).toBe(false);
  failure = new Error("offline");
  await client.invalidateQueries({
    queryKey: queryKeys.localAgentConfiguration("user", "org", "agent", "codex"),
  });
  await waitFor(() => expect(view.getByRole("button", { name: "Try again" })).toBeDefined());
  expect(view.getByText("C:/work")).toBeDefined();
  failure = new ApiError("FORBIDDEN", "forbidden", 403);
  fireEvent.click(view.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(view.queryByText("C:/work")).toBeNull());
  expect(view.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(view.getByRole("button", { name: "Choose folder" }).hasAttribute("disabled")).toBe(true);
  client.clear();
});
