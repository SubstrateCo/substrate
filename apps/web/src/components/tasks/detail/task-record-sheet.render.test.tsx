import "@/components/test-support";
import { act, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

// The task details are their own test's concern; this one checks which task the sheet opens.
await mock.module("@/components/tasks/detail/task-detail", () => ({
  TaskDetailContent: ({ taskId }: { taskId: string }) => <p>Details of {taskId}</p>,
  TaskSheet: ({ children }: { children: unknown }) => children,
}));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({ ...router, useNavigate: () => () => {} }));
const requests = await import("@/api/tasks/requests");
// The task's own read stays in flight unless a test writes its result into the cache.
await mock.module("@/api/tasks/requests", () => ({
  ...requests,
  getProjectTasks: () => new Promise(() => {}),
  getTaskInspector: ({ data }: { data: { taskEntityId: string } }) => {
    if (data.taskEntityId === "gone")
      return Promise.reject(Object.assign(new Error("Not found"), { status: 404 }));
    return new Promise(() => {});
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const { queryKeys } = await import("@/queries/keys");
const { TaskRecordContent } = await import("./task-record-sheet");

const projectEntityId = "01000000-0000-7000-8000-000000000000";
const task = (entityId: string, archivedAt?: string) => ({
  entityId,
  projectEntityId,
  parentTaskEntityId: null,
  title: `Task ${entityId}`,
  status: "not_started" as const,
  priority: "none" as const,
  assigneeActorEntityId: null,
  dueDate: null,
  ...(archivedAt && { archivedAt }),
});

/** A sheet for the task, over a cached project whose open list has one open task. */
function sheet(
  taskEntityId: string,
  read?: ReturnType<typeof task> | null,
  seed?: (client: InstanceType<typeof QueryClient>) => void,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(queryKeys.project("org", projectEntityId), {
    project: { entityId: projectEntityId, name: "Launch", archivedAt: null },
    level: "owner",
    currentActorEntityId: "actor",
    members: [],
    actors: [],
    tasks: [task("open")],
    archivedParents: [],
    archivedCount: 1,
    links: [],
  });
  if (read !== undefined)
    client.setQueryData(queryKeys.projectTask("org", projectEntityId, taskEntityId), read);
  seed?.(client);
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
          <TaskRecordContent projectEntityId={projectEntityId} taskEntityId={taskEntityId} />
        </WorkspaceScopeContext>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { view, client };
}

test("an archived task that is not in the open list opens through its own read", () => {
  const { view } = sheet("archived", task("archived", "2026-12-01T00:00:00.000Z"));
  expect(view.getByText("Details of archived")).toBeDefined();
  expect(view.queryByText("Task unavailable")).toBeNull();
  view.unmount();
});

test("an archived task shows a loading state until its read arrives", async () => {
  const { view, client } = sheet("later");
  expect(view.getByRole("status", { name: "Loading task" })).toBeDefined();
  expect(view.queryByText("Task unavailable")).toBeNull();
  await act(async () => {
    client.setQueryData(queryKeys.taskInspector("org", projectEntityId, "later"), {
      ...client.getQueryData<object>(queryKeys.project("org", projectEntityId)),
      tasks: [task("later", "2026-12-01T00:00:00.000Z")],
    });
    // The query cache notifies its observers on the next timer tick.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(view.getByText("Details of later")).toBeDefined();
  view.unmount();
});

test("a task that is gone from the project stays unavailable", async () => {
  const { view } = sheet("gone", null);
  await waitFor(() => expect(view.getByText("Task unavailable")).toBeDefined());
  view.unmount();
});

test("a late archived-task read cannot replace the newly selected task", async () => {
  const { view, client } = sheet("first");
  try {
    view.rerender(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
            <TaskRecordContent projectEntityId={projectEntityId} taskEntityId="second" />
          </WorkspaceScopeContext>
        </TooltipProvider>
      </QueryClientProvider>,
    );
    await act(async () => {
      client.setQueryData(queryKeys.taskInspector("org", projectEntityId, "first"), {
        ...client.getQueryData<object>(queryKeys.project("org", projectEntityId)),
        tasks: [task("first", "2026-12-01T00:00:00.000Z")],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.queryByText("Details of first")).toBeNull();
    expect(view.getByRole("status", { name: "Loading task" })).toBeDefined();
    await act(async () => {
      client.setQueryData(queryKeys.taskInspector("org", projectEntityId, "second"), {
        ...client.getQueryData<object>(queryKeys.project("org", projectEntityId)),
        tasks: [task("second", "2026-12-01T00:00:00.000Z")],
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.getByText("Details of second")).toBeDefined();
    expect(view.queryByText("Details of first")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("an open task opens from the open list", () => {
  const { view } = sheet("open");
  expect(view.getByText("Details of open")).toBeDefined();
  view.unmount();
});

test("a task opened from the Archived tab's loaded page needs no read of its own", () => {
  const archived = task("listed-archived", "2026-12-01T00:00:00.000Z");
  const { view } = sheet("listed-archived", undefined, (cache) =>
    cache.setQueryData(queryKeys.projectArchivedTasks("org", projectEntityId), {
      pages: [{ items: [archived], nextCursor: null }],
      pageParams: [undefined],
    }),
  );
  expect(view.getByText("Details of listed-archived")).toBeDefined();
  view.unmount();
});
