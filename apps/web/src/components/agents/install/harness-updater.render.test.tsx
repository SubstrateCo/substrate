import type { HarnessInstallState } from "@substrate/contracts/harness-runtime";

import { installHarnessDeviceFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HarnessUpdater } = await import("./harness-updater");
const { queryKeys } = await import("@/queries/keys");

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  clearHarnessDeviceFixture();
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

for (const cancelDuringStartup of [false, true]) {
  test(`cancellation ${cancelDuringStartup ? "during startup" : "while running"} waits for native cleanup, then refreshes harness readiness and clears stale models`, async () => {
    const started = Promise.withResolvers<HarnessInstallState>();
    const requested = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    const cancelled: string[] = [];
    let state = running;
    const bridge = {
      synchronize: async () => ({ organizationId: "org" }),
      status: async () => ({
        connected: true,
        organizationId: "org",
        harnesses: [
          {
            harness: "claude",
            available: state.status === "running",
            docsUrl: "https://example.com/setup",
            update: { command: "claude update", required: false, busy: false },
          },
        ],
      }),
      installHarness: async () => (cancelDuringStartup ? started.promise : state),
      readInstall: async () => ({ ...state, output: "" }),
      cancelInstall: async ({ jobId }: { jobId: string }) => {
        cancelled.push(jobId);
        requested.resolve();
        await stopped.promise;
        state = { ...running, status: "cancelled" };
      },
    };
    installHarnessDeviceFixture(bridge);
    const { Providers, client } = await appProviders({
      scope: { organizationId: "org", userId: "user" },
    });
    const modelsKey = queryKeys.harnessModels("user", "org", "claude");
    client.setQueryData(modelsKey, { status: "ready", models: [{ id: "stale-model" }] });
    const view = render(
      <Providers>
        <HarnessUpdater>
          {(update) => (
            <Button type="button" onClick={() => update?.("claude")}>
              Open updater
            </Button>
          )}
        </HarnessUpdater>
      </Providers>,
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
      if (!cancelDuringStartup)
        await waitFor(() =>
          expect(client.getQueryData(queryKeys.harnessInstall("user", "org", jobId))).toMatchObject(
            {
              status: "running",
            },
          ),
        );
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "Cancel" }));
      });
      if (cancelDuringStartup) {
        await act(async () => {
          started.resolve(state);
        });
      }
      await waitFor(() => expect(view.getByText("Stopping Claude Code update")).toBeDefined());
      await requested.promise;
      expect(cancelled).toEqual([jobId]);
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
}
