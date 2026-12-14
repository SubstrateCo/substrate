import "@/components/test-support";
import type { HarnessInstallState } from "@substrate/contracts/harness-runtime";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { HarnessUpdater } = await import("./harness-updater");
const { queryKeys } = await import("@/queries/keys");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
});

const jobId = "b0b52e27-74ee-4ab7-87cc-26c304068de3";
const running: HarnessInstallState = {
  jobId,
  harness: "claude",
  action: "update",
  status: "running",
  output: "> claude update\n",
  cursor: 16,
  hasMore: false,
  outputTruncated: false,
};

test("cancellation waits for native cleanup, then refreshes harness readiness and clears stale models", async () => {
  const requested = Promise.withResolvers<void>();
  const stopped = Promise.withResolvers<void>();
  let state = running;
  const bridge = {
    synchronize: async () => ({ organizationId: "org" }),
    status: async () => ({
      harnesses: [
        {
          harness: "claude",
          available: state.status === "running",
          docsUrl: "https://example.com/setup",
          update: { command: "claude update", required: false, busy: false },
        },
      ],
    }),
    installHarness: async () => state,
    readInstall: async () => ({ ...state, output: "" }),
    cancelInstall: async () => {
      requested.resolve();
      await stopped.promise;
      state = { ...running, status: "cancelled" };
    },
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const modelsKey = queryKeys.harnessModels("user", "org", "claude");
  client.setQueryData(modelsKey, { status: "ready", models: [{ id: "stale-model" }] });
  const view = render(
    <QueryClientProvider client={client}>
      <HarnessUpdater>
        {(update) => (
          <Button type="button" onClick={() => update?.("claude")}>
            Open updater
          </Button>
        )}
      </HarnessUpdater>
    </QueryClientProvider>,
  );
  try {
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Open updater" }));
    });
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Update" })).toHaveProperty("disabled", false),
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Update" }));
    });
    await waitFor(() =>
      expect(client.getQueryData(queryKeys.harnessInstall("user", "org", jobId))).toMatchObject({
        status: "running",
      }),
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Cancel" }));
      await requested.promise;
    });
    expect(view.getByRole("dialog")).toBeDefined();
    expect(client.getQueryData(queryKeys.harnessInstall("user", "org", jobId))).toMatchObject({
      status: "running",
    });
    expect(client.getQueryData(modelsKey)).toBeDefined();
    await act(async () => {
      stopped.resolve();
    });
    await waitFor(() => {
      expect(client.getQueryData(queryKeys.harnessInstall("user", "org", jobId))).toMatchObject({
        status: "cancelled",
      });
      expect(client.getQueryData(modelsKey)).toBeUndefined();
      expect(client.getQueryData(queryKeys.harnessStatus("user", "org"))).toMatchObject([
        { harness: "claude", available: false },
      ]);
    });
  } finally {
    stopped.resolve();
    await act(async () => {
      cleanup();
      client.clear();
    });
  }
});
