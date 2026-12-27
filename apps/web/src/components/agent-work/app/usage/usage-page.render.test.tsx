import { queryOptions } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { z } from "zod";

await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => true,
  useCoarsePointer: () => false,
}));
const server = { ...(await import("@/queries/agent-work/server")) };
await mock.module("@/queries/agent-work/server", () => ({
  ...server,
  agentStatusOptions: () =>
    queryOptions({
      queryKey: ["status"],
      queryFn: async () => [
        {
          userAgentId: "research",
          harness: "codex",
          state: "idle",
          quota: {
            receivedAt: new Date().toISOString(),
            pools: [
              { poolId: "plan", meters: [{ meterId: "weekly", window: "P7D", usedPercent: 29 }] },
            ],
          },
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
          harness: "codex",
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
    validateSearch: z.object({ agentFilter: z.string().optional() }),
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
    expect(view.getByText("71% left")).toBeTruthy();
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

test("limits remain accessible when local usage history is unavailable", async () => {
  localEnabled = false;
  const { Providers, client } = await appProviders({
    scope: { userId: "owner", organizationId: "org" },
  });
  const root = createRootRoute({
    component: () => (
      <Providers>
        <AgentsWorkspace section="usage" view="work" />
      </Providers>
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  try {
    await view.findByText("Usage stays on the desktop that ran the agent", {}, { timeout: 5000 });
    await act(async () =>
      fireEvent.mouseDown(view.getByRole("tab", { name: "Limits" }), { button: 0, ctrlKey: false }),
    );
    expect(await view.findByText("71% left")).toBeTruthy();
    expect(view.queryByText("Usage stays on the desktop that ran the agent")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    localEnabled = true;
  }
});
