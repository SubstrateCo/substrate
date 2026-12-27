import { QueryClient } from "@tanstack/react-query";

import { resolveDevice } from "@/api/device/runtime";
import {
  installHarnessDeviceFixture,
  clearHarnessDeviceFixture,
  deviceA,
} from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { turn } from "@/lib/agent-work/test-support";
import { queryKeys } from "@/queries/keys";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";

const local = await import("@/queries/agent-work/bridge/local");
await mock.module("@/queries/agent-work/bridge/local", () => ({
  ...local,
  localWorkEnabled: () => true,
}));
const { ActivityTurnTranscript } = await import("./turn-transcript");

afterEach(() => {
  cleanup();
  clearHarnessDeviceFixture();
  vi.useRealTimers();
});

test("a live duration tick updates the header without reading the transcript again", async () => {
  vi.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, staleTime: Infinity, gcTime: Infinity } },
  });
  const Providers = await appProviders({
    client,
    scope: { userId: "user", organizationId: "org" },
  });
  installHarnessDeviceFixture({});
  const target = resolveDevice("org", deviceA);
  if (target.kind !== "device") throw new Error("Device unavailable.");
  const snapshot = { status: "connected" as const };
  Object.assign(target.connection, { getSnapshot: () => snapshot, start: () => {} });
  const current = turn({ startedAt: new Date().toISOString(), executionDeviceId: deviceA });
  client.setQueryData(queryKeys.agentWorkTurn("user", "org", current.id), current);
  client.setQueryData(queryKeys.agentWorkHomed("user", "org"), [
    { userAgentId: current.userAgentId },
  ]);
  let reads = 0;
  const events = Array.from({ length: 1000 }, (_, seq) => ({
    seq,
    attempt: 1,
    kind: "activity",
    get data() {
      reads++;
      return { text: `step ${seq}` };
    },
  }));
  const key = queryKeys.agentWorkTurnEvents(
    "user",
    "org",
    current.id,
    undefined,
    current.userAgentId,
  );
  client.setQueryData(key, events);
  const view = render(
    <Providers>
      <ActivityTurnTranscript
        standalone
        agentId={current.userAgentId}
        agentName="Research"
        turnId={current.id}
        onClose={() => {}}
      />
    </Providers>,
  );
  expect(view.getByText("Working · 0s")).toBeDefined();
  expect(reads).toBeGreaterThanOrEqual(1000);
  reads = 0;
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect(view.getByText("Working · 1s")).toBeDefined();
  expect(reads).toBe(0);
  act(() => {
    client.setQueryData(key, [
      ...events,
      { seq: 1000, attempt: 2, kind: "activity", data: { text: "retrying" } },
    ]);
    vi.advanceTimersByTime(1);
  });
  expect(view.getByText(/Resumed after interruption/)).toBeDefined();
});
