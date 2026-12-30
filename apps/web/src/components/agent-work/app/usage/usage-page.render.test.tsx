import { queryOptions } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { queryKeys } from "@/queries/keys";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { z } from "zod";

await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => true,
  useCoarsePointer: () => false,
}));
const server = { ...(await import("@/queries/agent-work/server")) };
let reportAvailable = true;
let usedPercent = 29;
let antigravity = false;
await mock.module("@/queries/agent-work/server", () => ({
  ...server,
  agentStatusOptions: () =>
    queryOptions({
      queryKey: ["status"],
      queryFn: async () => [
        {
          userAgentId: "research",
          harness: antigravity ? "antigravity" : "codex",
          state: "idle",
          quota: reportAvailable
            ? {
                receivedAt: "2026-01-01T00:00:00.000Z",
                pools: [
                  {
                    poolId: "plan",
                    state: "available",
                    meters: [{ meterId: "weekly", window: "P7D", usedPercent }],
                  },
                  {
                    poolId: "credits",
                    state: "exhausted",
                    meters: [
                      { meterId: "balance", remaining: 0, unit: "credits", status: "exceeded" },
                    ],
                  },
                ],
              }
            : null,
        },
      ],
    }),
  needsYouOptions: () =>
    queryOptions({
      queryKey: ["needs-you"],
      queryFn: async () => ({ requests: [], turns: [], items: [], refreshInMs: null }),
    }),
}));
const catalog = { ...(await import("@/queries/agents/catalog")) };
await mock.module("@/queries/agents/catalog", () => ({
  ...catalog,
  agentCatalogQueryOptions: () =>
    queryOptions({
      queryKey: ["agents"],
      queryFn: async () => ({
        agents: ["research", "writer"].map((id) => ({
          id,
          name: id,
          kind: "harness",
          harness: antigravity ? "antigravity" : "codex",
          avatar: null,
        })),
      }),
    }),
}));
const local = { ...(await import("@/queries/agent-work/bridge/local")) };
let localEnabled = true;
await mock.module("@/queries/agent-work/bridge/local", () => ({
  ...local,
  localWorkEnabled: () => localEnabled,
  usageOptions: (userId: string, organizationId: string, days: number) =>
    queryOptions({
      queryKey: ["usage", userId, organizationId, days],
      queryFn: async () => ({ buckets: [], rows: [] }),
      enabled: localEnabled,
    }),
}));
const health = { ...(await import("@/queries/realtime/health")) };
await mock.module("@/queries/realtime/health", () => ({ ...health, useRealtimeLive: () => false }));

const { AgentsWorkspace } = await import("../agents-workspace-view");
const { HarnessAuthUpdates } = await import("@/components/agents/sign-in/harness-auth-updates");
const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
  await import("@tanstack/react-router");
test("usage route changes reset the range and restore the selected agent", async () => {
  const { Providers, client } = await appProviders({
    scope: { userId: "owner", organizationId: "org" },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/agents",
    validateSearch: z.object({
      agentFilter: z.string().optional(),
      usageTab: z.literal("limits").optional(),
    }),
    component: () => {
      const { agentFilter } = route.useSearch();
      return (
        <Providers>
          <AgentsWorkspace section="usage" view="work" agentFilter={agentFilter} />
        </Providers>
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ["/agents?agentFilter=research"] }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  try {
    await view.findByRole("button", { name: "Agent: research" }, { timeout: 5000 });
    const choose = async (name: string, option: string) => {
      await act(async () => fireEvent.click(view.getByRole("button", { name })));
      await act(async () => fireEvent.click(view.getByRole("option", { name: option })));
    };
    expect(view.queryByRole("button", { name: "Clear filters" })).toBeNull();
    await choose("Period: 7 days", "30 days");
    await choose("Metric: Cost", "Tokens");
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    expect(await view.findByText("71% left")).toBeTruthy();
    expect(router.state.location.search).toMatchObject({ usageTab: "limits" });
    expect(view.queryByLabelText("Usage filters")).toBeNull();
    expect(view.queryByRole("button", { name: /^Period:/ })).toBeNull();
    expect(view.queryByRole("button", { name: /^Metric:/ })).toBeNull();
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Overview" }), {
        button: 0,
        ctrlKey: false,
      }),
    );
    expect(view.getByRole("button", { name: "Period: 30 days" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Metric: Tokens" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Agent: research" })).toBeTruthy();
    await choose("Filter", "Harness");
    await act(async () => fireEvent.click(view.getByRole("option", { name: "Codex" })));
    await act(async () => fireEvent.click(view.getByRole("option", { name: "Claude Code" })));
    await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: /1 agent.*2 harnesses/ })),
    );
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Remove Harness filter" })),
    );
    expect(view.getByRole("button", { name: "Agent: research" })).toBeTruthy();
    expect(view.queryByRole("button", { name: /1 agent.*2 harnesses/ })).toBeNull();
    await act(async () =>
      fireEvent.click(view.getByRole("button", { name: "Remove Agent filter" })),
    );
    expect(view.queryByRole("button", { name: "Agent: research" })).toBeNull();

    await act(async () => router.navigate({ href: "/agents?agentFilter=writer" }));
    expect(view.getByRole("button", { name: "Agent: writer" })).toBeTruthy();
    await choose("Period: 7 days", "90 days");
    await act(async () => router.navigate({ href: "/agents" }));
    expect(view.queryByRole("button", { name: "Remove Agent filter" })).toBeNull();
    expect(view.getByRole("button", { name: "Period: 7 days" })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

async function renderUsage(reload = false) {
  const { Providers, client } = await appProviders({
    scope: { userId: "owner", organizationId: "org" },
  });
  const root = createRootRoute();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/agents",
    validateSearch: z.object({ usageTab: z.literal("limits").optional() }),
    component: () => (
      <Providers>
        {reload && <HarnessAuthUpdates userId="owner" organizationId="org" />}
        <AgentsWorkspace section="usage" view="work" />
      </Providers>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({
      initialEntries: [reload ? "/agents?usageTab=limits" : "/agents"],
    }),
  });
  if (reload) {
    client.setQueryData(
      queryKeys.harnessQuota("owner", "org", "antigravity"),
      {
        accounts: [{ label: "Previous" }],
        quota: {
          receivedAt: "2026-01-01T00:00:00.000Z",
          pools: [{ poolId: "cached", meters: [{ meterId: "cached", usedPercent: 99 }] }],
        },
      },
      { updatedAt: Date.now() - 120_000 },
    );
  }
  await router.load();
  const view = render(<RouterProvider router={router} />);
  return { view, client };
}

test("opening Limits picks up a new report without local history and separates empty credits", async () => {
  localEnabled = false;
  reportAvailable = false;
  const { view, client } = await renderUsage();
  try {
    await view.findByText("Usage stays on the desktop that ran the agent", {}, { timeout: 5000 });
    reportAvailable = true;
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    expect(await view.findByText("71% left")).toBeTruthy();
    expect(view.getByText("0 credits remaining")).toBeTruthy();
    expect(view.queryByText("Limit reached")).toBeNull();
    expect(view.queryByText("Allowance exhausted")).toBeNull();
    expect(view.queryByText("Status unavailable")).toBeNull();
    expect(view.queryByText("Usage stays on the desktop that ran the agent")).toBeNull();
    usedPercent = 66;
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Refresh limits" })));
    expect(await view.findByText("34% left")).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
    localEnabled = true;
    reportAvailable = true;
    usedPercent = 29;
  }
});

test("Limits reuses local pools on a warm revisit and refreshes on request, then falls back to server", async () => {
  antigravity = true;
  const reads: string[] = [];
  Object.defineProperty(window, "substrateAgentWork", {
    configurable: true,
    value: { homedAgents: async () => [{ userAgentId: "writer" }, { userAgentId: "research" }] },
  });
  Object.defineProperty(window, "substrateHarness", {
    configurable: true,
    value: {
      synchronize: async () => ({ organizationId: "org" }),
      readQuota: async ({ harness }: { harness: string }) => {
        reads.push(harness);
        if (reads.length === 3) throw new Error("Quota read failed");
        if (reads.length > 3) return null;
        return {
          pools: [
            { poolId: "gemini", label: "Gemini", meters: [{ meterId: "a", usedPercent: 25 }] },
            {
              poolId: "shared",
              label: "Claude and GPT",
              meters: [{ meterId: "b", usedPercent: reads.length * 10 }],
            },
          ],
        };
      },
    },
  });
  const { view, client } = await renderUsage();
  try {
    await view.findByRole("tab", { name: "Limits" });
    expect(reads).toEqual([]);
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    expect(await view.findByText("90% left")).toBeTruthy();
    expect(view.getByText("Gemini")).toBeTruthy();
    expect(view.getByText("Claude and GPT")).toBeTruthy();
    expect(view.queryByText("71% left")).toBeNull();
    expect(reads).toEqual(["antigravity"]);
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Overview" }), {
        button: 0,
        ctrlKey: false,
      }),
    );
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    expect(await view.findByText("90% left")).toBeTruthy();
    expect(reads).toEqual(["antigravity"]);
    const refresh = () =>
      act(async () => fireEvent.click(view.getByRole("button", { name: "Refresh limits" })));
    await refresh();
    expect(await view.findByText("80% left")).toBeTruthy();
    expect(reads).toEqual(["antigravity", "antigravity"]);
    await refresh();
    expect(await view.findByText(/Showing the last available limits/)).toBeTruthy();
    expect(view.getByText("80% left")).toBeTruthy();
    usedPercent = 55;
    await refresh();
    expect(await view.findByText("45% left")).toBeTruthy();
    expect(view.queryByText("Claude and GPT")).toBeNull();
    expect(view.getByText(/Couldn’t refresh local limits/)).toBeTruthy();
    expect(view.queryByText(/Checked|Reported/)).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    Reflect.deleteProperty(window, "substrateHarness");
    Reflect.deleteProperty(window, "substrateAgentWork");
    antigravity = false;
    usedPercent = 29;
  }
});

test("reloading Limits refreshes a cached account even without a local status or quota", async () => {
  antigravity = true;
  reportAvailable = false;
  let account: string | null = "Current";
  let authChanged: () => void = () => {};
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  Object.defineProperty(window, "substrateAgentWork", {
    configurable: true,
    value: { homedAgents: async () => [{ userAgentId: "writer" }] },
  });
  Object.defineProperty(window, "substrateHarness", {
    configurable: true,
    value: {
      synchronize: async () => ({ organizationId: "org" }),
      onStatusChange: () => () => {},
      onAuthChange: (notify: (event: { organizationId: string; harness: string }) => void) => {
        authChanged = () => notify({ organizationId: "org", harness: "antigravity" });
        return () => {};
      },
      readQuota: async () => {
        const label = account;
        if (!label) throw new Error("Unavailable");
        if (label === "Late") {
          started.resolve();
          await pending.promise;
        }
        return { pools: [], accounts: [{ label }] };
      },
    },
  });
  const { view, client } = await renderUsage(true);
  try {
    expect(await view.findByText("Current")).toBeTruthy();
    expect(await view.findByText("Usage limits unavailable")).toBeTruthy();
    expect(view.queryByText(/Couldn’t refresh local limits/)).toBeNull();
    expect(view.queryByText("No current limits from this desktop.")).toBeNull();
    expect(view.queryByText("1% left")).toBeNull();
    account = "New";
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Try again" })));
    expect(await view.findByText("New")).toBeTruthy();
    account = "Late";
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Refresh limits" })));
    await started.promise;
    expect(
      await view.findByRole("status", { name: "Loading Google Antigravity limits" }),
    ).toBeTruthy();
    expect(view.getByText("New")).toBeTruthy();
    account = "Switched";
    await act(async () => authChanged());
    expect(await view.findByText("Switched")).toBeTruthy();
    await act(async () => pending.resolve());
    expect(view.queryByText("Late")).toBeNull();
    account = null;
    reportAvailable = true;
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Refresh limits" })));
    expect(await view.findByText("71% left")).toBeTruthy();
    expect(view.getByText("Switched")).toBeTruthy();
  } finally {
    pending.resolve();
    view.unmount();
    client.clear();
    Reflect.deleteProperty(window, "substrateHarness");
    Reflect.deleteProperty(window, "substrateAgentWork");
    antigravity = false;
    reportAvailable = true;
  }
});
