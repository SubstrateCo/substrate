import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { queryKeys } from "../keys";
import type { ProjectTask } from "./project-patch";
import { useProjectTask } from "./use-project-task";
import { renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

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
