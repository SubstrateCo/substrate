import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let tasksEnabled = true;
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
await mock.module("@/components/workspace/apps/organization-apps-context", () => ({
  useOrganizationApps: () => ({ enabled: (app: string) => app === "tasks" && tasksEnabled }),
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({
    children,
    to: _to,
    search: _search,
    resetScroll: _resetScroll,
    ...props
  }: {
    children: ReactNode;
    to?: string;
    search?: object;
    resetScroll?: boolean;
  }) => (
    <a href="/record" {...props}>
      {children}
    </a>
  ),
}));
const tasks = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...tasks,
  getAssignedTasks: async () => {
    throw new Error("Refresh unavailable");
  },
}));
const { AssignedWork } = await import("./inbox-assigned");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const tasksKey = [...queryKeys.responsible("org"), "tasks"];
const task = {
  entityId: "task",
  title: "Later task",
  projectEntityId: "project",
  projectName: "Project",
  status: "in_progress",
  dueDate: "2026-12-08",
};

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tasksKey, {
    items: [task, { ...task, entityId: "undated", title: "Undated task", dueDate: null }],
    hasMore: false,
  });
  function Content() {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <AssignedWork today="2026-12-03" />
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Content />);
  return { client, view, Content };
}

test("failed assignment refreshes keep the loaded work instead of replacing it with a missing-work error", async () => {
  const { client, view } = setup();
  try {
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.responsible("org") });
    });
    await waitFor(() => expect(client.getQueryState(tasksKey)?.status).toBe("error"));
    expect(view.getByText("Later task")).toBeTruthy();
    expect(view.getByText("Undated task")).toBeTruthy();
    expect(view.queryByText("Couldn't load your work")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("disabling Tasks hides cached task assignments", () => {
  const { client, view, Content } = setup();
  try {
    expect(view.getByText("Later task")).toBeTruthy();
    tasksEnabled = false;
    act(() => view.rerender(<Content />));
    expect(view.queryByText("Later task")).toBeNull();
    expect(view.getByText("Nothing assigned to you")).toBeTruthy();
  } finally {
    tasksEnabled = true;
    view.unmount();
    client.clear();
  }
});
