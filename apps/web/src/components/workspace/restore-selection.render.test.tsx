import "@/components/test-support";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import { createContext, useContext } from "react";

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { RestoreSelection } = await import("./restore-selection");

afterEach(cleanup);

async function fixture(to: "/messages" | "/tasks", initialUrl: string) {
  const Selection = createContext<string | undefined>(undefined);
  function Page() {
    const id = useContext(Selection);
    return id ? <RestoreSelection to={to} id={id} /> : null;
  }
  const root = createRootRoute();
  const before = createRoute({ getParentRoute: () => root, path: "/before" });
  const route = createRoute({
    getParentRoute: () => root,
    path: to === "/tasks" ? "/tasks/" : "/messages",
    validateSearch: (search) => search,
    component: Page,
  });
  const history = createMemoryHistory({
    initialEntries: ["/before", initialUrl],
    initialIndex: 1,
  });
  const router = createRouter({
    routeTree: root.addChildren([before, route]),
    history,
  });
  const page = (id: string | undefined) => (
    <Selection value={id}>
      <RouterProvider router={router} />
    </Selection>
  );
  const view = render(page(undefined));
  await waitFor(() => {
    expect(router.state.status).toBe("idle");
    expect(router.state.location.pathname).toBe(to);
  });
  return {
    history,
    router,
    async select(id: string | undefined) {
      await act(async () => {
        view.rerender(page(id));
      });
    },
  };
}

for (const to of ["/messages", "/tasks"] as const) {
  const key = to === "/messages" ? "conversationId" : "projectId";

  test(`${to} waits for a ready selection, then replaces the URL so Back skips the automatic restore`, async () => {
    const initialUrl = `${to}?workspaceId=org&view=compact`;
    const f = await fixture(to, initialUrl);
    expect(f.history.location.href).toBe(initialUrl);
    expect(f.history.length).toBe(2);

    await f.select(undefined);
    expect(f.history.location.href).toBe(initialUrl);
    expect(f.history.length).toBe(2);

    await f.select("remembered");
    await waitFor(() =>
      expect(f.router.state.location.search).toMatchObject({
        workspaceId: "org",
        view: "compact",
        [key]: "remembered",
      }),
    );
    expect(new URLSearchParams(f.history.location.search).get(key)).toBe("remembered");
    expect(f.history.length).toBe(2);

    await act(async () => {
      f.history.back();
    });
    await waitFor(() => expect(f.router.state.location.pathname).toBe("/before"));
  });
}
