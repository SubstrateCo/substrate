import "@/components/test-support";
import type { ReactNode } from "react";

import { act, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Navigate: () => null,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("../projects/project-pane", () => ({
  ProjectPane: ({ tab, taskId }: { tab: string; taskId?: string }) => (
    <>
      <p>Selected project</p>
      <p>Background: {tab}</p>
      {taskId && <p>Opened task: {taskId}</p>}
    </>
  ),
}));
await mock.module("./project-sidebar", () => ({ ProjectSidebar: () => null }));
const requests = await import("@/api/tasks/requests");
let projectReads = 0;
let locationReads = 0;
await mock.module("@/api/tasks/requests", () => ({
  ...requests,
  listProjects: async () => [{ entityId: "project", name: "Project" }],
  getProject: async () => {
    projectReads++;
    throw new Error("Unexpected project read");
  },
  getTaskLocation: async () => {
    locationReads++;
    return { projectEntityId: "project" };
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { queryKeys } = await import("@/queries/keys");
const { TasksWorkspace } = await import("./tasks-workspace");

test.each([
  { tab: "archived" as const, background: "archived" },
  { tab: undefined, background: "tasks" },
  { tab: "settings" as const, background: "tasks" },
])("opening a task preserves the expected background from $tab", ({ tab, background }) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.project("org", "project"), { tasks: [{ entityId: "task" }] });
  const ui = render(
    <QueryClientProvider client={client}>
      <TasksWorkspace projectId="project" taskId="task" tab={tab} />
    </QueryClientProvider>,
  );
  try {
    expect(ui.getByText(`Background: ${background}`)).toBeDefined();
    expect(ui.getByText("Opened task: task")).toBeDefined();
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("opening a cached task observes its project without another project or location request", async () => {
  projectReads = 0;
  locationReads = 0;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 0 } } });
  client.setQueryData(queryKeys.project("org", "project"), { tasks: [{ entityId: "task" }] });
  const ui = render(
    <QueryClientProvider client={client}>
      <TasksWorkspace projectId="project" taskId="task" />
    </QueryClientProvider>,
  );
  try {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(ui.getByText("Selected project")).toBeDefined();
    expect({ projectReads, locationReads }).toEqual({ projectReads: 0, locationReads: 0 });
    expect(
      client
        .getQueryCache()
        .find({ queryKey: queryKeys.project("org", "project"), exact: true })
        ?.getObserversCount(),
    ).toBe(1);
  } finally {
    ui.unmount();
    client.clear();
  }
});
