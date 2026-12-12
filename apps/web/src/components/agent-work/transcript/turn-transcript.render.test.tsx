import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { turn } from "@/lib/agent-work/test-support";
import { queryKeys } from "@/queries/keys";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ userId: "user", organizationId: "org" }),
}));
const local = await import("@/queries/agent-work/bridge/local");
await mock.module("@/queries/agent-work/bridge/local", () => ({
  ...local,
  localWorkEnabled: () => true,
}));
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { ActivityTurnTranscript } = await import("./turn-transcript");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("a live duration tick updates the header without reading the transcript again", () => {
  vi.useFakeTimers();
  const client = new QueryClient({
    defaultOptions: { queries: { enabled: false, staleTime: Infinity, gcTime: Infinity } },
  });
  const current = turn({ startedAt: new Date().toISOString() });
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
  const key = queryKeys.agentWorkTurnEvents("user", "org", current.id);
  client.setQueryData(key, events);
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ActivityTurnTranscript
          standalone
          agentId={current.userAgentId}
          agentName="Research"
          turnId={current.id}
          onClose={() => {}}
        />
      </TooltipProvider>
    </QueryClientProvider>,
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
