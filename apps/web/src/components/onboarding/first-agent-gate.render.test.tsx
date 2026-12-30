import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import { lazy } from "react";

import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const surfaces = await import("@/components/workspace/lazy-surfaces");
await mock.module("@/components/workspace/lazy-surfaces", () => ({
  ...surfaces,
  LazyFirstAgentOnboarding: lazy(() => Promise.reject(new Error("Onboarding chunk unavailable"))),
}));
const bridges = await import("@/lib/desktop/bridges");
await mock.module("@/lib/desktop/bridges", () => ({
  ...bridges,
  harnessBridge: () => ({}),
}));
const { FirstAgentGate } = await import("./first-agent-gate");
const { ErrorScreen } = await import("@/components/feedback/states/error-screen");
const { ThemeProvider } = await import("@/components/theme/theme-provider");
const { ComposerDrafts } = await import("@/components/messaging/composer/composer-draft-context");
const { createDraftStore } = await import("@/components/messaging/composer/draft-store");
const { registerDraftConfirmation, registerDraftSource } =
  await import("@/lib/navigation/unsaved-drafts");
const { queryKeys } = await import("@/queries/keys");

test("retrying failed onboarding protects drafts before reloading the rejected lazy module", async () => {
  const scope = { userId: "user", organizationId: "workspace" };
  const { Providers, client } = await appProviders({ scope });
  client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } });
  client.setQueryData(queryKeys.agents(scope.userId), { agents: [] });
  const reload = spyOn(window.location, "reload").mockImplementation(() => {});
  const errors = spyOn(console, "error").mockImplementation(() => {});
  let discard = false;
  const ask = mock(async () => discard);
  const flush = mock(async () => {});
  const stopDraft = registerDraftSource({
    entries: () => [["conversation", "Unsent message"]],
    flush,
  });
  const stopAsk = registerDraftConfirmation(ask);
  const root = createRootRoute({
    errorComponent: () => <ErrorScreen onRetry={() => void router.invalidate()} />,
  });
  const index = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <FirstAgentGate>Workspace</FirstAgentGate>,
  });
  const router = createRouter({
    routeTree: root.addChildren([index]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const view = render(
    <Providers>
      <ThemeProvider>
        <ComposerDrafts value={createDraftStore()}>
          <RouterProvider router={router} />
        </ComposerDrafts>
      </ThemeProvider>
    </Providers>,
  );
  try {
    await view.findByRole("button", { name: "Try again" });
    expect(reload).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Try again" })));
    expect(ask).toHaveBeenCalledWith(["Message draft"]);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    expect(view.getByRole("button", { name: "Try again" })).toBeDefined();

    discard = true;
    await act(async () => fireEvent.click(view.getByRole("button", { name: "Try again" })));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(flush).toHaveBeenCalledTimes(2);
  } finally {
    cleanup();
    stopDraft();
    stopAsk();
    reload.mockRestore();
    errors.mockRestore();
    client.clear();
  }
});
