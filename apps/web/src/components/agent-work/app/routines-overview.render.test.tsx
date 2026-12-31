import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import type { ComponentProps, ReactNode } from "react";

import { appProviders, renderCounter } from "@/components/test-support";
import { turn } from "@/lib/agent-work/test-support";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, setSystemTime, test, vi } from "bun:test";

let agentFilter = "deleted";
const hooks = await import("../work-hooks");
await mock.module("../work-hooks", () => ({
  ...hooks,
  useAgentsSearch: () => [{ agentFilter }, () => {}],
}));
await mock.module("@/queries/realtime/health", () => ({ useRealtimeLive: () => true }));
const layout = await import("@/components/layout/page-layout");
await mock.module("@/components/layout/page-layout", () => ({
  ...layout,
  SplitOverviewLayout: ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
    <>
      {children}
      {aside}
    </>
  ),
}));
const workUi = { ...(await import("../work-ui")) };
const avatarRenders = renderCounter();
await mock.module("../work-ui", () => ({
  ...workUi,
  AttentionAgentAvatar: (props: ComponentProps<typeof workUi.AttentionAgentAvatar>) => {
    avatarRenders.hit(props.name);
    return <workUi.AttentionAgentAvatar {...props} />;
  },
}));
const upcomingModule = { ...(await import("./upcoming-routines")) };
const upcomingRenders = renderCounter();
await mock.module("./upcoming-routines", () => ({
  ...upcomingModule,
  UpcomingRoutines: (props: ComponentProps<typeof upcomingModule.UpcomingRoutines>) => {
    upcomingRenders.hit("upcoming");
    return <upcomingModule.UpcomingRoutines {...props} />;
  },
}));
const workListModule = { ...(await import("./work-list")) };
const workListRenders = renderCounter();
await mock.module("./work-list", () => ({
  ...workListModule,
  WorkList: (props: ComponentProps<typeof workListModule.WorkList>) => {
    workListRenders.hit("list");
    return <workListModule.WorkList {...props} />;
  },
}));
let overviewPages: unknown[] = [];
let agentSchedules: AgentRoutineView[] = [];
const read = mock(async (_ids: string[]) => overviewPages);
await mock.module("@/queries/agent-work/server", () => ({
  routineOverviewOptions: (_user: string, _org: string, ids: string[]) => ({
    queryKey: ["routines", ids],
    queryFn: () => read(ids),
    initialPageParam: null,
    getNextPageParam: () => undefined,
    enabled: ids.length > 0,
  }),
  routinesOptions: (_user: string, _org: string, id: string) => ({
    queryKey: ["schedules", id],
    queryFn: async () => agentSchedules.filter((routine) => routine.userAgentId === id),
  }),
  needsYouOptions: () => ({
    queryKey: ["needs-you"],
    queryFn: async () => ({ requests: [] }),
  }),
}));
const { RoutinesOverview } = await import("./routines-overview");

test.each(["deleted", "remaining"])(
  "routine selection recovers a deleted agent without disabling remaining agents (%s)",
  async (selection) => {
    agentFilter = selection;
    overviewPages = [];
    agentSchedules = [];
    read.mockClear();
    const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
    const view = render(
      <Providers>
        <RoutinesOverview
          agents={[
            { id: "remaining", name: "Remaining", avatar: "" },
            { id: "other", name: "Other", avatar: "" },
          ]}
          catalog={{ status: "ready", data: {}, error: null }}
          onRetryCatalog={() => {}}
          onSelect={() => {}}
          onManage={() => {}}
        />
      </Providers>,
    );
    try {
      await waitFor(() =>
        expect(read.mock.calls).toEqual([
          [selection === "deleted" ? ["other", "remaining"] : ["remaining"]],
        ]),
      );
      await view.findByRole("heading", {
        name: selection === "deleted" ? "No routines yet" : "No matching routine runs",
      });
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);

test("a live running routine ticks its elapsed label without re-rendering avatars, upcoming schedules, or history rows", async () => {
  vi.useFakeTimers();
  setSystemTime(new Date("2026-12-31T12:00:00.000Z"));
  agentFilter = "all";
  const runningTurn = turn({
    id: "turn-live",
    userAgentId: "agent-1",
    sessionId: "session-live",
    sessionKind: "routine",
    status: "running",
    createdAt: "2026-12-31T12:00:00.000Z",
    startedAt: "2026-12-31T12:00:00.000Z",
    finishedAt: null,
  });
  const historyTurn = turn({
    id: "turn-done",
    userAgentId: "agent-1",
    sessionId: "session-done",
    sessionKind: "routine",
    status: "completed",
    outcome: "replied",
    createdAt: "2026-12-31T11:00:00.000Z",
    startedAt: "2026-12-31T11:00:00.000Z",
    finishedAt: "2026-12-31T11:01:00.000Z",
  });
  overviewPages = [
    {
      agentId: "agent-1",
      activity: {
        sessions: [],
        currentTurns: [runningTurn],
        turns: [historyTurn],
        queue: [],
        subjects: {
          "turn-live": "Daily digest",
          "turn-done": "Morning sync",
        },
        nextCursor: null,
        refreshInMs: null,
      },
    },
  ];
  agentSchedules = [
    {
      id: "routine-1",
      userAgentId: "agent-1",
      name: "Daily digest",
      prompt: "Summarize daily updates",
      cron: "0 9 * * *",
      timezone: "UTC",
      destination: { conversationId: "conversation", threadId: null },
      catchUp: "latest",
      enabled: true,
      revision: 1,
      approvedRevision: 1,
      expiresAt: null,
      maxRuns: null,
      runsStarted: 1,
      nextFireAt: "2026-12-31T13:00:00.000Z",
      lastFiredAt: "2026-12-31T12:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ];
  const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
  const view = render(
    <Providers>
      <RoutinesOverview
        agents={[{ id: "agent-1", name: "Planner", avatar: "" }]}
        catalog={{ status: "ready", data: {}, error: null }}
        onRetryCatalog={() => {}}
        onSelect={() => {}}
        onManage={() => {}}
      />
    </Providers>,
  );
  try {
    await view.findByText("Working · 0s");
    expect(view.getByText("Morning sync")).toBeTruthy();
    expect(view.getByText("Up next")).toBeTruthy();

    avatarRenders.reset();
    upcomingRenders.reset();
    workListRenders.reset();

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(view.getByText("Working · 1s")).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(view.getByText("Working · 2s")).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(view.getByText("Working · 3s")).toBeTruthy();

    expect(avatarRenders.total()).toBe(0);
    expect(upcomingRenders.total()).toBe(0);
    expect(workListRenders.total()).toBe(0);
  } finally {
    view.unmount();
    Providers.client.clear();
    vi.useRealTimers();
    setSystemTime();
  }
});
