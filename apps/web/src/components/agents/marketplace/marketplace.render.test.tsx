import "@/components/test-support";
import { afterEach, expect, mock, test } from "bun:test";
import { z } from "zod";

const { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } =
  await import("@tanstack/react-router");
const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react");

await mock.module("@/components/agent-work/app/agents-workspace-view", () => ({
  AgentsWorkspace: () => null,
}));

const { Route } = await import("@/routes/_authenticated/_frame/_workspace/agents");
const { AgentMarketplace } = await import("./marketplace");
const { TooltipProvider } = await import("@/components/ui/tooltip");

afterEach(cleanup);

async function fixture(url = "/agents?workspaceId=org&section=marketplace") {
  const root = createRootRoute();
  const workspace = createRoute({
    getParentRoute: () => root,
    id: "_authenticated/_frame/_workspace",
    validateSearch: z.object({ workspaceId: z.string().optional() }),
  });
  const route = createRoute({
    getParentRoute: () => workspace,
    path: "agents",
    validateSearch: Route.options.validateSearch,
    component: () => (
      <TooltipProvider>
        <AgentMarketplace agents={[]} onOpenAgent={() => {}} onUseRoutineDraft={() => {}} />
      </TooltipProvider>
    ),
  });
  const history = createMemoryHistory({ initialEntries: [url] });
  const router = createRouter({
    routeTree: root.addChildren([workspace.addChildren([route])]),
    history,
    scrollRestoration: true,
  });
  const view = render(<RouterProvider router={router} />);
  await waitFor(() => expect(router.state.status).toBe("idle"));
  return { ...view, history, router };
}

test("marketplace selection follows browser history without losing the filtered list's place", async () => {
  const view = await fixture();
  const search = await view.findByRole("searchbox", { name: "Search marketplace" });
  expect(view.history.location.href).toBe("/agents?workspaceId=org&section=marketplace");
  expect(view.history.length).toBe(1);
  fireEvent.input(search, { target: { value: "research" } });
  await waitFor(() =>
    expect(view.queryAllByRole("link", { name: "View Chief Bot" }).length).toBe(0),
  );
  const tile = view.getByRole("link", { name: "View Research Analyst" });
  const destination = new URL(tile.getAttribute("href")!, "http://localhost");
  expect(destination.searchParams.get("templateId")).toBe("research-analyst");
  expect(destination.searchParams.get("workspaceId")).toBe("org");
  const scroller = tile.closest<HTMLElement>('[data-slot="page-body"]')!;
  scroller.scrollTop = 240;
  fireEvent.scroll(scroller);
  tile.focus();
  await act(async () => fireEvent.click(tile));
  await view.findByRole("link", { name: "Back to marketplace" });
  expect(view.router.state.location.search).toMatchObject({ templateId: "research-analyst" });
  expect(scroller.scrollTop).toBe(0);

  await act(async () => view.history.back());
  await waitFor(() =>
    expect(view.getByRole("searchbox", { name: "Search marketplace" })).toHaveProperty(
      "value",
      "research",
    ),
  );
  expect(scroller.scrollTop).toBe(240);
  expect(document.activeElement).toBe(view.getByRole("link", { name: "View Research Analyst" }));

  scroller.scrollTop = 320;
  fireEvent.scroll(scroller);
  await act(async () => view.history.forward());
  const close = await view.findByRole("link", { name: "Back to marketplace" });
  expect(view.router.state.location.search).toMatchObject({ templateId: "research-analyst" });
  await act(async () => fireEvent.click(close));
  await waitFor(() =>
    expect(view.getByRole("searchbox", { name: "Search marketplace" })).toHaveProperty(
      "value",
      "research",
    ),
  );
  expect(view.router.state.location.search.templateId).toBeUndefined();
  expect(scroller.scrollTop).toBe(320);
});

test("a copied marketplace detail URL restores its selection on a fresh mount", async () => {
  const url = "/agents?workspaceId=org&section=marketplace&templateId=research-analyst";
  const first = await fixture(url);
  await first.findByRole("link", { name: "Back to marketplace" });
  expect(first.queryByRole("searchbox", { name: "Search marketplace" })).toBeNull();
  cleanup();

  const reloaded = await fixture(first.history.location.href);
  await reloaded.findByRole("link", { name: "Back to marketplace" });
  expect(reloaded.getByRole("heading", { name: "Research Analyst" })).toBeDefined();
  expect(reloaded.router.state.location.search).toMatchObject({
    workspaceId: "org",
    section: "marketplace",
    templateId: "research-analyst",
  });
});
