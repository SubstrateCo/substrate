import type { HarnessInspection } from "@substrate/contracts/harness-runtime";
import type { HarnessChange } from "@substrate/contracts/harness/ipc";

import { installHarnessDeviceFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HarnessAvailability } = await import("./harness-availability");
const { useHarnessReadiness } = await import("../runtime/use-harness-readiness");
const { queryKeys } = await import("@/queries/keys");
const { canUseHarness } = await import("@/lib/agents/harness/harness-readiness");
const { createDeviceEventBatcher, invalidateDeviceEventQueries } =
  await import("@/queries/device/events");
const { getDeviceRuntime, platformOrigin } = await import("@/api/device/runtime");

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  clearHarnessDeviceFixture();
});

function RuntimeStep() {
  const { readiness } = useHarnessReadiness();
  return (
    <>
      <HarnessAvailability harness="codex" />
      <Button type="button" disabled={!canUseHarness(readiness.codex)}>
        Next: Model
      </Button>
    </>
  );
}

test("checking again after installing Codex clears its cached unavailable catalog and unlocks onboarding", async () => {
  let installed = false;
  const bridge = {
    synchronize: async () => ({ organizationId: "org" }),
    status: async () => ({
      connected: true,
      organizationId: "org",
      harnesses: [
        {
          harness: "codex",
          available: installed,
          docsUrl: "https://example.com/install",
          missing: installed
            ? undefined
            : { code: "not-installed", message: "Codex is not installed." },
        },
      ],
    }),
    listModels: async () => ({
      harness: "codex",
      status: installed ? "ready" : "unavailable",
      models: [],
    }),
  };
  installHarnessDeviceFixture(bridge);
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  client.setQueryData(queryKeys.harnessModels("user", "org", "codex"), {
    harness: "codex",
    status: "unavailable",
    models: [],
  });
  const view = render(
    <Providers>
      <RuntimeStep />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText(/Codex isn’t installed/)).toBeDefined());
  expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", true);
  installed = true;
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Check again" }));
  });
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", false),
  );
  expect(client.getQueryData(queryKeys.harnessModels("user", "org", "codex"))).toMatchObject({
    status: "ready",
  });
  client.clear();
});

test("a fast harness unlocks agent creation while siblings check, even when its hint races the initial snapshot", async () => {
  const first = Promise.withResolvers<{
    connected: boolean;
    organizationId: string;
    harnesses: HarnessInspection[];
  }>();
  const requested = Promise.withResolvers<void>();
  let notify: ((change: HarnessChange) => void) | undefined;
  let reads = 0;
  let synchronizations = 0;
  const probes: string[] = [];
  const bridge = {
    onAuthChange: () => () => {},
    onStatusChange: (callback: typeof notify) => {
      notify = callback;
      return () => {
        notify = undefined;
      };
    },
    synchronize: async () => {
      synchronizations++;
      return { organizationId: "org" };
    },
    status: async () => {
      reads++;
      if (reads === 1) {
        requested.resolve();
        return first.promise;
      }
      return {
        connected: true,
        organizationId: "org",
        harnesses: [{ harness: "codex", available: true, docsUrl: "https://example.com/setup" }],
      };
    },
    listModels: async ({ harness }: { harness: string }) => {
      probes.push(harness);
      return { harness, status: "ready", models: [] };
    },
  };
  installHarnessDeviceFixture(bridge);
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const batcher = createDeviceEventBatcher(
    {
      platformOrigin: platformOrigin(),
      userId: "user",
      deviceId: getDeviceRuntime().localDeviceId!,
    },
    (matches) => {
      invalidateDeviceEventQueries(client, matches);
    },
  );
  notify = (change) => {
    batcher.receive({
      version: 1,
      id: crypto.randomUUID(),
      type: "resync",
      organizationId: change.organizationId,
    });
    batcher.flush();
  };
  const view = render(
    <Providers>
      <RuntimeStep />
    </Providers>,
  );
  try {
    await requested.promise;
    expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", true);
    expect(view.getByText("Checking Codex")).toBeDefined();
    await act(async () => {
      notify?.({ organizationId: "another-org", harness: "codex" });
    });
    expect(reads).toBe(1);
    await act(async () => {
      notify?.({ organizationId: "org", harness: "codex" });
      first.resolve({ connected: true, organizationId: "org", harnesses: [] });
    });
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", false),
    );
    expect(probes).toEqual(["codex"]);
    // Two snapshot reads, but only model discovery synchronizes configuration.
    expect(reads).toBe(2);
    expect(synchronizations).toBe(0);
  } finally {
    first.resolve({ connected: true, organizationId: "org", harnesses: [] });
    await act(async () => {
      cleanup();
      client.clear();
    });
  }
});
