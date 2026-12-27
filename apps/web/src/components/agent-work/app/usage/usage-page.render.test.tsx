import { queryOptions } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { z } from "zod";

await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => true,
  useCoarsePointer: () => false,
}));
const server = { ...(await import("@/queries/agent-work/server")) };
await mock.module("@/queries/agent-work/server", () => ({
  ...server,
  agentStatusOptions: () => queryOptions({ queryKey: ["status"], queryFn: async () => [] }),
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
          avatar: null,
        })),
      }),
    }),
}));
const local = { ...(await import("@/queries/agent-work/bridge/local")) };
await mock.module("@/queries/agent-work/bridge/local", () => ({
  ...local,
  localWorkEnabled: () => true,
  usageOptions: (userId: string, organizationId: string, days: number) =>
    queryOptions({
      queryKey: ["usage", userId, organizationId, days],
      queryFn: async () => ({ buckets: [], rows: [] }),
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
    await view.findByText("Clear filters");
    const ranges = within(view.getByLabelText("Usage time range"));
    const selectedRange = () => ranges.getByRole("radio", { checked: true }).textContent;
    expect(selectedRange()).toBe("7d");
    expect(view.getByRole("button", { name: "Agent: research" })).toBeTruthy();
    expect(view.getByRole("button", { name: "Clear filters" })).toBeTruthy();
    await act(async () => fireEvent.click(ranges.getByRole("radio", { name: "30d" })));
    expect(selectedRange()).toBe("30d");
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Clear filters" })));
    expect(view.queryByRole("button", { name: "Clear filters" })).toBeNull();

    await act(async () => router.navigate({ href: "/agents?agentFilter=writer" }));
    const current = within(view.getByLabelText("Usage time range"));
    expect(current.getByRole("radio", { checked: true }).textContent).toBe("7d");
    expect(view.getByRole("button", { name: "Agent: writer" })).toBeTruthy();
    await act(async () => fireEvent.click(current.getByRole("radio", { name: "90d" })));
    await act(async () => router.navigate({ href: "/agents" }));
    expect(view.queryByRole("button", { name: "Clear filters" })).toBeNull();
    expect(
      within(view.getByLabelText("Usage time range")).getByRole("radio", {
        checked: true,
      }).textContent,
    ).toBe("7d");
  } finally {
    view.unmount();
    client.clear();
  }
});
