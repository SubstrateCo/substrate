import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";

import type { ReactNode } from "react";

import { WorkspaceScopeContext } from "@/components/workspace/workspace-scope-context";
import { queryKeys } from "@/queries/keys";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const reads: string[] = [];
const detail = {
  project: { entityId: "project", name: "Project", description: "", taskLabels: [] },
  level: "view" as const,
  currentActorEntityId: "actor",
  actors: [],
  tasks: [
    {
      entityId: "task",
      projectEntityId: "project",
      parentTaskEntityId: null,
      title: "External task",
      status: "not_started" as const,
      priority: "none" as const,
      assigneeActorEntityId: null,
      dueDate: null,
    },
  ],
  links: [],
};
let denied = false;
let failed = false;
const requests = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...requests,
  getTaskInspector: async () => {
    reads.push("inspector");
    if (denied) throw Object.assign(new Error("Denied"), { status: 404 });
    if (failed) throw new Error("Offline");
    return detail;
  },
  getProject: async () => {
    reads.push("project-detail");
    return { ...detail, members: [], archivedParents: [], archivedCount: 0 };
  },
}));
// Keep this test at the connected sheet's boundary, without opening discussion/attachment UI.
await mock.module("./task-detail", () => ({
  TaskDetailContent: ({ task }: { task: { title: string } }) => <p>{task.title}</p>,
  TaskDetail: () => <p>Legacy detail</p>,
  TaskSheet: ({ children }: { children: ReactNode }) => children,
}));
const { TaskRecordContent } = await import("./task-record-sheet");
const { TooltipProvider } = await import("@/components/ui/tooltip");

afterEach(() => {
  cleanup();
  reads.length = 0;
  denied = false;
  failed = false;
});

function fixture(seedProject = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false, gcTime: Infinity } },
  });
  if (seedProject)
    client.setQueryData(queryKeys.project("org", "project"), {
      ...detail,
      members: [],
      archivedParents: [],
      archivedCount: 0,
    });
  const root = createRootRoute({
    component: () => <TaskRecordContent projectEntityId="project" taskEntityId="task" />,
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </WorkspaceScopeContext>
    </QueryClientProvider>,
  );
  return { client, view };
}

test("an external inspector has a one-inspector, zero-project-detail read budget", async () => {
  const { client, view } = fixture();
  try {
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(reads).toEqual(["inspector"]);
    await waitFor(() => expect(view.getByText("External task")).toBeTruthy());
    expect(client.getQueryData(queryKeys.project("org", "project"))).toBeUndefined();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("access loss hides a previously loaded inspector rather than showing cached private data", async () => {
  const { client, view } = fixture();
  try {
    await waitFor(() => expect(view.getByText("External task")).toBeTruthy());
    denied = true;
    await act(() =>
      client.invalidateQueries({ queryKey: queryKeys.taskInspector("org", "project", "task") }),
    );
    await waitFor(() => expect(view.getByText("Task unavailable")).toBeTruthy());
    expect(view.queryByText("External task")).toBeNull();
    expect(reads).toEqual(["inspector", "inspector"]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a warm project seeds the inspector without reads but cannot mask later access loss", async () => {
  const { client, view } = fixture(true);
  try {
    await waitFor(() => expect(view.getByText("External task")).toBeTruthy());
    expect(reads).toEqual([]);
    denied = true;
    await act(() =>
      client.invalidateQueries({ queryKey: queryKeys.taskInspector("org", "project") }),
    );
    await waitFor(() => expect(view.getByText("Task unavailable")).toBeTruthy());
    expect(view.queryByText("External task")).toBeNull();
    expect(reads).toEqual(["inspector"]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a failed inspector read stays an error rather than becoming an empty or inaccessible task", async () => {
  failed = true;
  const { client, view } = fixture();
  try {
    await waitFor(() => expect(view.getByText("Couldn’t load task")).toBeTruthy());
    expect(view.queryByText("Task unavailable")).toBeNull();
    expect(reads).toEqual(["inspector"]);
  } finally {
    view.unmount();
    client.clear();
  }
});
