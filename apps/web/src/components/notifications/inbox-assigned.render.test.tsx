import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import * as objects from "@/api/objects";
import { queryKeys } from "@/queries/keys";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

let tasksEnabled = true;
let refreshError = new Error("Refresh unavailable");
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
    throw refreshError;
  },
}));
const { AssignedWork } = await import("./inbox-assigned");
const { TaskPreviewProvider } = await import("@/components/tasks/task-preview-provider");
const { fieldAvailabilityOptions } = await import("@/queries/objects/availability");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const tasksKey = [...queryKeys.responsible("org"), "tasks"];
const task = {
  entityId: "task",
  title: "Later task",
  projectEntityId: "project",
  projectName: "Project",
  status: "in_progress",
  dueDate: "2026-12-08",
};

function setup(previews = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(tasksKey, {
    items: [
      task,
      {
        ...task,
        entityId: "undated",
        projectEntityId: "shared",
        projectName: "Shared project",
        title: "Undated task",
        dueDate: null,
      },
    ],
    hasMore: false,
  });
  function Content() {
    return (
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
            <TaskPreviewProvider
              organizationId="org"
              userId="user"
              enabled={previews && tasksEnabled}
            >
              <AssignedWork today="2026-12-03" />
            </TaskPreviewProvider>
          </WorkspaceScopeContext>
        </TooltipProvider>
      </QueryClientProvider>
    );
  }
  const view = render(<Content />);
  return { client, view, Content };
}

test("one workspace lookup covers private and shared assignments and retirement removes cached dates, groups and statuses", async () => {
  const scope = { organizationId: "org", userId: "user", objectKey: "task" as const };
  const catalog = {
    objectKey: "task" as const,
    schemaVersion: 1,
    fields: ["projectEntityId", "dueDate", "status"].map((id) => ({
      id,
      operations: ["read" as const],
    })),
  };
  const load = spyOn(objects, "loadFieldAvailability").mockResolvedValue(catalog);
  const { client, view } = setup(true);
  try {
    await view.findByText("Next 7 days");
    expect(view.getByText("No date")).toBeDefined();
    expect(view.getAllByText("In progress").length).toBeGreaterThan(0);
    expect(view.getByText("Shared project")).toBeDefined();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0]![0].data.projectEntityId).toBeUndefined();
    load.mockResolvedValue({ ...catalog, fields: [] });
    await act(async () => {
      await client.invalidateQueries({ queryKey: fieldAvailabilityOptions(scope).queryKey });
    });
    expect(load).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(view.queryByText("Next 7 days")).toBeNull());
    expect(view.queryByText("No date")).toBeNull();
    expect(view.queryByText("No due date")).toBeNull();
    expect(view.queryByText(/In progress|Shared project/)).toBeNull();
    expect(view.getByText("Later task")).toBeDefined();
    expect(view.getByText("Undated task")).toBeDefined();
  } finally {
    view.unmount();
    client.clear();
    load.mockRestore();
  }
});

test("a denied assignment refresh removes cached private and shared rows", async () => {
  const { client, view } = setup();
  try {
    expect(view.getByText("Later task")).toBeDefined();
    refreshError = Object.assign(new Error("Denied"), { status: 403 });
    await act(async () => {
      await client.invalidateQueries({ queryKey: queryKeys.responsible("org") });
    });
    await waitFor(() => expect(view.queryByText("Later task")).toBeNull());
    expect(view.queryByText("Undated task")).toBeNull();
  } finally {
    refreshError = new Error("Refresh unavailable");
    view.unmount();
    client.clear();
  }
});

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
