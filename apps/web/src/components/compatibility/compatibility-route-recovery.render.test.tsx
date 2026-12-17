import "@/components/test-support";
import { apiProtocol, compatibilityPolicy } from "@substrate/contracts/compatibility";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { createCompatibilityController } = await import("@/api/compatibility/controller");
const { createCompatibilityLoader } = await import("@/api/compatibility/route");
const { CompatibilityGate } = await import("./compatibility-gate");
const { CompatibilityRouteRecovery } = await import("./compatibility-route-recovery");
const { PageLoading } = await import("@/components/feedback/states/page-loading");
const { Textarea } = await import("@/components/ui/textarea");

afterEach(cleanup);

test.each(["incompatible", "offline"])(
  "retrying an %s startup loads the workspace without refreshing the page",
  async (failure) => {
    let recovering = false;
    const controller = createCompatibilityController(
      Object.assign(
        async () => {
          if (recovering) return Response.json(compatibilityPolicy);
          if (failure === "offline") throw new Error("offline");
          return Response.json({ supportedProtocols: [apiProtocol + 1] });
        },
        { preconnect: globalThis.fetch.preconnect },
      ),
    );
    const loadData = mock(() => "workspace");
    const root = createRootRoute({
      beforeLoad: createCompatibilityLoader(controller),
      pendingComponent: PageLoading,
      pendingMs: 0,
      pendingMinMs: 0,
      errorComponent: () => <CompatibilityRouteRecovery controller={controller} />,
    });
    const child = createRoute({
      getParentRoute: () => root,
      path: "/",
      loader: loadData,
      component: () => <Textarea aria-label="Message draft" />,
    });
    const router = createRouter({
      routeTree: root.addChildren([child]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    const view = render(
      <CompatibilityGate controller={controller}>
        <RouterProvider router={router} />
      </CompatibilityGate>,
    );
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Check again" }) !== null).toBe(true),
    );
    expect(loadData).not.toHaveBeenCalled();
    recovering = true;
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Check again" })));
    await waitFor(() =>
      expect(view.queryByRole("textbox", { name: "Message draft" }) !== null).toBe(true),
    );
    expect(view.queryByRole("dialog") === null).toBe(true);
    expect(loadData).toHaveBeenCalledTimes(1);
  },
);
