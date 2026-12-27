import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../keys";
import type { ProjectTask } from "./project-patch";
import { useProjectTask } from "./use-project-task";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";

type TaskSelection = { tasks: ProjectTask[]; taskId: string | null };

for (const source of ["invalidated", "denied"] as const)
  test(`an archive marked ${source} cannot seed a ready task`, () => {
    const client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false } },
    });
    const task: ProjectTask = {
      entityId: "archived",
      projectEntityId: "project",
      parentTaskEntityId: null,
      title: "Private archived task",
      status: "not_started",
      priority: "none",
      assigneeActorEntityId: null,
      dueDate: null,
      archivedAt: "2026-12-01",
    };
    const archiveKey = queryKeys.projectArchivedTasks("org", "project");
    client.setQueryData(archiveKey, {
      pages: [{ items: [task], nextCursor: null }],
      pageParams: [undefined],
    });
    client
      .getQueryCache()
      .find({ queryKey: archiveKey, exact: true })!
      .setState(
        source === "invalidated"
          ? { isInvalidated: true }
          : { status: "error", error: new ApiError("FORBIDDEN", "Access denied.", 403) },
      );
    const view = renderHook(() => useProjectTask("org", "project", { tasks: [] }, "archived"), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    try {
      expect(view.result.current?.state).toEqual({ status: "loading" });
    } finally {
      view.unmount();
      client.clear();
    }
  });

test("opening an archived task reuses its loaded archive page and freshness instead of loading again", () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const task: ProjectTask = {
    entityId: "archived",
    projectEntityId: "project",
    parentTaskEntityId: null,
    title: "Archived",
    status: "not_started",
    priority: "none",
    assigneeActorEntityId: null,
    dueDate: null,
    archivedAt: "2026-12-01T00:00:00.000Z",
  };
  const archiveKey = queryKeys.projectArchivedTasks("org", "project");
  client.setQueryData(
    archiveKey,
    {
      pages: [
        { items: [], nextCursor: "next" },
        { items: [task], nextCursor: null },
      ],
      pageParams: [undefined, "next"],
    },
    { updatedAt: 123 },
  );
  let reads = 0;
  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "fetch") reads++;
  });
  const view = renderHook(() => useProjectTask("org", "project", { tasks: [] }, "archived"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  try {
    expect(view.result.current?.state).toEqual({ status: "ready", task });
    expect(
      client.getQueryState(queryKeys.projectTask("org", "project", "archived"))?.dataUpdatedAt,
    ).toBe(123);
    expect(reads).toBe(0);
  } finally {
    view.unmount();
    stop();
    client.clear();
  }
});

test("project task selection follows listed and unlisted transitions and close/reopen without stale selection", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const task: ProjectTask = {
    entityId: "task",
    projectEntityId: "project",
    parentTaskEntityId: null,
    title: "Listed",
    status: "not_started",
    priority: "none",
    assigneeActorEntityId: null,
    dueDate: null,
  };
  const archived = { ...task, title: "Archived", archivedAt: "2026-12-01" };
  const key = queryKeys.projectTask("org", "project", task.entityId);
  let reads = 0;
  let resolve!: (value: ProjectTask) => void;
  client.setQueryDefaults(key, {
    queryFn: () => {
      reads++;
      return new Promise<ProjectTask>((done) => {
        resolve = done;
      });
    },
  });
  // The hook supplies its query function. Seed its pending read through the cache so transitions
  // can be held at the same observable boundary as an in-flight server response.
  const pending = client.query({ queryKey: key });
  const view = renderHook<ReturnType<typeof useProjectTask>, TaskSelection>(
    ({ tasks, taskId }) => useProjectTask("org", "project", { tasks }, taskId),
    {
      initialProps: { tasks: [task], taskId: task.entityId },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  try {
    expect(view.result.current?.state).toEqual({ status: "ready", task });
    view.rerender({ tasks: [], taskId: task.entityId });
    expect(view.result.current?.state).toEqual({ status: "loading" });
    await act(async () => {
      resolve(archived);
      await pending;
    });
    await waitFor(() =>
      expect(view.result.current?.state).toEqual({ status: "ready", task: archived }),
    );
    const restored = { ...task, title: "Restored" };
    view.rerender({ tasks: [restored], taskId: task.entityId });
    expect(view.result.current?.state).toEqual({ status: "ready", task: restored });
    view.rerender({ tasks: [], taskId: null });
    expect(view.result.current).toBeUndefined();
    act(() => {
      client.setQueryData(key, { ...archived, title: "Updated while closed" });
    });
    view.rerender({ tasks: [], taskId: task.entityId });
    expect(view.result.current?.state).toEqual({
      status: "ready",
      task: { ...archived, title: "Updated while closed" },
    });
    expect(reads).toBe(1);
  } finally {
    view.unmount();
    client.clear();
  }
});
