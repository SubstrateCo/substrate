import { appProviders } from "@/components/test-support";
import { render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
  await import("@tanstack/react-router");

let desktop = false;
await mock.module("@/hooks/media/use-media-query", () => ({
  useMinWidth: () => desktop,
  useCoarsePointer: () => false,
}));

const { AgentsWorkspaceSidebar } = await import("./agents-workspace-sidebar");
const { PageLayout } = await import("@/components/layout/page-layout");

test.each([
  [false, 0],
  [false, 3],
  [true, 0],
  [true, 3],
] as const)(
  "agent section navigation keeps workspace targets, selection and attention counts (desktop=%s, count=%s)",
  async (wide, pendingCount) => {
    desktop = wide;
    const Providers = await appProviders({ scope: { organizationId: "org", userId: "owner" } });
    const root = createRootRoute();
    const route = createRoute({
      getParentRoute: () => root,
      path: "/agents",
      component: () => (
        <Providers>
          <PageLayout id="agents" aria-label="Agents" mobileView="sidebar">
            <AgentsWorkspaceSidebar
              agents={[]}
              assistants={[]}
              catalog={{ status: "ready", data: {}, error: null }}
              status={() => undefined}
              selectedSection="routines"
              pendingCount={pendingCount}
              newAgentButton={null}
              onCreate={() => {}}
              onRetry={() => {}}
            />
          </PageLayout>
        </Providers>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history: createMemoryHistory({ initialEntries: ["/agents"] }),
    });
    const view = render(<RouterProvider router={router} />);
    try {
      await view.findAllByRole("navigation", { name: "Agent views" });
      const navs = view.getAllByRole("navigation", { name: "Agent views" });
      expect(navs).toHaveLength(wide ? 1 : 2);
      expect(view.queryByRole("region", { name: "Your agents" })).toBeNull();
      expect(!!view.queryByText("Create your first agent")).toBe(!wide);
      for (const nav of navs) {
        const links = within(nav).getAllByRole("link");
        expect(links.map((link) => link.textContent)).toEqual([
          pendingCount ? `Needs you, ${pendingCount}` : "Needs you",
          "Routines",
          "Usage",
          "Marketplace",
          "Connections",
        ]);
        for (const [index, section] of [
          "needs-you",
          "routines",
          "usage",
          "marketplace",
          "connections",
        ].entries()) {
          const link = links[index]!;
          const target = new URL(link.getAttribute("href")!, "http://localhost");
          expect(target.pathname).toBe("/agents");
          expect(target.searchParams.get("workspaceId")).toBe("org");
          expect(target.searchParams.get("section")).toBe(section);
          expect(link.getAttribute("aria-current")).toBe(section === "routines" ? "page" : null);
        }
      }
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);
