import "@/components/test-support";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
  useSearch,
} from "@tanstack/react-router";

import { useState, type ReactNode } from "react";

import { taskViews } from "@/components/tasks/list/task-filters";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";
import { z } from "zod";

const reads: string[] = [];
const directoryReads: string[] = [];
const projectReads: string[] = [];
let pending: Promise<void> | undefined;
let failed = false;
let directoryFailed = false;
const api = { ...(await import("@/api/tasks/requests")) };
await mock.module("@/api/tasks/requests", () => ({
  ...api,
  listProjects: async ({ data }: { data: { organizationId: string } }) => {
    directoryReads.push(data.organizationId);
    if (directoryFailed) throw new Error("Directory unavailable");
    return [];
  },
  getProject: async ({ data }: { data: { organizationId: string; projectEntityId: string } }) => {
    projectReads.push(`${data.organizationId}:${data.projectEntityId}`);
    return { tasks: [] };
  },
  getTask: async ({ data }: { data: { organizationId: string; taskEntityId: string } }) => {
    reads.push(`${data.organizationId}:${data.taskEntityId}`);
    await pending;
    if (failed) throw new Error("Task unavailable");
    return { description: `Description ${reads.length}` };
  },
}));
const { projectsQueryOptions, taskQueryOptions } = await import("./options");
const { loadTasksRoute } = await import("./route");
const { TaskOpenLink } = await import("@/components/tasks/task-open-link");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  reads.length = 0;
  directoryReads.length = 0;
  projectReads.length = 0;
  pending = undefined;
  failed = false;
  directoryFailed = false;
});

async function fixture() {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false, gcTime: Infinity } },
  });
  const selected = mock(() => {});
  let startDrag = () => {};
  const root = createRootRouteWithContext<{
    queryClient: QueryClient;
    organizationId: string;
  }>()();
  const route = createRoute({
    getParentRoute: () => root,
    path: "/tasks",
    validateSearch: z.object({
      workspaceId: z.string(),
      projectId: z.string(),
      taskId: z.string().optional(),
      layout: z.enum(taskViews).optional(),
      tab: z.enum(["tasks", "archived"]).optional(),
    }),
    loaderDeps: ({ search }) => ({
      projectId: search.projectId,
      taskId: search.taskId,
      workspaceId: search.workspaceId,
    }),
    preloadStaleTime: 0,
    loader: ({ context, deps }) => loadTasksRoute(context, deps.taskId, deps.projectId),
    component: Page,
  });
  function Detail({ taskId }: { taskId: string }) {
    const query = useQuery(taskQueryOptions("org", taskId));
    return <p>{query.isError ? "Task unavailable" : query.data?.description}</p>;
  }
  function Page(): ReactNode {
    const { taskId } = useSearch({ strict: false });
    const [dragging, setDragging] = useState(false);
    startDrag = () => setDragging(true);
    return (
      <>
        <TaskOpenLink
          task={{ entityId: "first", projectEntityId: "project" }}
          onClick={selected}
          dragging={dragging}
        >
          First task
        </TaskOpenLink>
        <TaskOpenLink task={{ entityId: "second", projectEntityId: "project" }}>
          Second task
        </TaskOpenLink>
        <TaskOpenLink task={{ entityId: "dragged", projectEntityId: "project" }} dragging>
          Dragged task
        </TaskOpenLink>
        {taskId && <Detail taskId={taskId} />}
      </>
    );
  }
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({
      initialEntries: ["/tasks?workspaceId=org&projectId=project&layout=board&tab=archived"],
    }),
    context: { queryClient: client, organizationId: "org" },
    defaultPreload: false,
    defaultPendingMinMs: 0,
  });
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
        <RouterProvider router={router} />
      </WorkspaceScopeContext>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.queryByRole("link", { name: "First task" })).not.toBeNull());
  expect(directoryReads).toEqual(["org"]);
  expect(projectReads).toEqual(["org:project"]);
  vi.useFakeTimers();
  return {
    client,
    router,
    view,
    selected,
    startDrag: () => startDrag(),
    first: view.getByRole("link", { name: "First task" }),
    second: view.getByRole("link", { name: "Second task" }),
    close() {
      view.unmount();
      client.clear();
    },
  };
}

test("task route intent budget reads only initial project data on mount, nothing on fast sweeps and shares hover with opening", async () => {
  const f = await fixture();
  try {
    await act(() => advanceTimersAsync(1_000));
    expect(reads).toEqual([]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
    for (let index = 0; index < 20; index++) {
      fireEvent.mouseEnter(f.first);
      await act(() => advanceTimersAsync(20));
      fireEvent.mouseLeave(f.first);
    }
    expect(reads).toEqual([]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
    fireEvent.mouseEnter(f.first);
    await act(() => advanceTimersAsync(150));
    expect(reads).toEqual(["org:first"]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
    await act(async () => {
      fireEvent.click(f.first);
      await advanceTimersAsync(1);
    });
    expect(reads).toEqual(["org:first"]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
    expect(f.selected).toHaveBeenCalledTimes(1);
    expect(f.router.state.location.search).toMatchObject({
      workspaceId: "org",
      projectId: "project",
      taskId: "first",
      layout: "board",
      tab: "archived",
    });
    expect(f.view.getByText("Description 1")).toBeTruthy();
  } finally {
    f.close();
  }
});

test("task route intent keeps active drags outside the preload budget", async () => {
  const f = await fixture();
  try {
    const dragged = f.view.getByRole("link", { name: "Dragged task" });
    fireEvent.mouseEnter(dragged);
    fireEvent.focus(dragged);
    await act(() => advanceTimersAsync(150));
    expect(reads).toEqual([]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
    fireEvent.mouseEnter(f.first);
    await act(() => advanceTimersAsync(50));
    act(() => f.startDrag());
    await act(() => advanceTimersAsync(150));
    expect(reads).toEqual([]);
    expect(directoryReads).toEqual(["org"]);
    expect(projectReads).toEqual(["org:project"]);
  } finally {
    f.close();
  }
});

test("task route modified clicks retain link behavior without selecting the current pane", async () => {
  const f = await fixture();
  try {
    fireEvent.click(f.first, { ctrlKey: true });
    await act(() => advanceTimersAsync(1));
    expect(f.selected).not.toHaveBeenCalled();
    expect(f.router.state.location.search.taskId).toBeUndefined();
    expect(reads).toEqual([]);
  } finally {
    f.close();
  }
});

test("task route keyboard preload cannot hide Query invalidation behind Router cache", async () => {
  const f = await fixture();
  try {
    fireEvent.focus(f.second);
    await act(() => advanceTimersAsync(50));
    fireEvent.blur(f.second);
    fireEvent.focus(f.first);
    await act(() => advanceTimersAsync(150));
    expect(reads).toEqual(["org:first"]);
    await f.client.invalidateQueries({ queryKey: taskQueryOptions("org", "first").queryKey });
    await act(async () => {
      fireEvent.click(f.first);
      await advanceTimersAsync(1);
    });
    expect(reads).toEqual(["org:first", "org:first"]);
    expect(f.view.getByText("Description 2")).toBeTruthy();
  } finally {
    f.close();
  }
});

test("task route opening shares an in-flight intent read", async () => {
  const f = await fixture();
  let release!: () => void;
  pending = new Promise<void>((resolve) => (release = resolve));
  try {
    fireEvent.mouseEnter(f.first);
    await act(() => advanceTimersAsync(150));
    fireEvent.click(f.first);
    await act(() => advanceTimersAsync(1));
    expect(reads).toEqual(["org:first"]);
    await act(async () => {
      release();
      await advanceTimersAsync(1);
    });
    expect(reads).toEqual(["org:first"]);
    expect(f.view.getByText("Description 1")).toBeTruthy();
  } finally {
    release();
    f.close();
  }
});

test("task route loading isolates workspace cache keys and leaves failures to detail UI", async () => {
  const f = await fixture();
  try {
    await loadTasksRoute({ queryClient: f.client, organizationId: "org" }, "first");
    await loadTasksRoute({ queryClient: f.client, organizationId: "other" }, "first");
    expect(reads).toEqual(["org:first", "other:first"]);
    expect(f.client.getQueryData(taskQueryOptions("other", "first").queryKey)).toEqual({
      description: "Description 2",
    });
    failed = true;
    await act(async () => {
      fireEvent.click(f.second);
      await advanceTimersAsync(1);
    });
    expect(f.router.state.matches.at(-1)?.status).toBe("success");
    expect(f.view.getByText("Task unavailable")).toBeTruthy();
  } finally {
    f.close();
  }
});

test("a failed project directory preload does not block loading the requested task", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  directoryFailed = true;
  try {
    await loadTasksRoute({ queryClient: client, organizationId: "org" }, "first");
    expect(reads).toEqual(["org:first"]);
    expect(client.getQueryData(taskQueryOptions("org", "first").queryKey)).toEqual({
      description: "Description 1",
    });
    expect(client.getQueryState(projectsQueryOptions("org").queryKey)?.status).toBe("error");
  } finally {
    client.clear();
  }
});
