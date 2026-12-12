import "@/components/test-support";
import type { ReactNode } from "react";

import type { ProjectDetail, Task } from "../types";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { Button } = await import("@/components/ui/button");
const { Input } = await import("@/components/ui/input");
const { Heading } = await import("@/components/ui/heading");

const task: Task = {
  entityId: "child",
  projectEntityId: "project",
  parentTaskEntityId: "parent",
  title: "Child",
  status: "not_started",
  priority: "none",
  assigneeActorEntityId: null,
  dueDate: null,
};
const parent = {
  ...task,
  entityId: "parent",
  parentTaskEntityId: null,
  title: "Archived parent",
  archivedAt: "2026-12-01",
};
let detail: ProjectDetail;
const loadedProject = mock(() => ({ resource: { data: detail } }));
let sectionsPending = false;
const parentReads: string[][] = [];
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
await mock.module("@/queries/tasks/use-project", () => ({
  useLoadedProject: loadedProject,
}));
await mock.module("@/queries/records/detail-readiness", () => ({
  useRecordSectionsPending: () => sectionsPending,
}));
await mock.module("@/queries/tasks/mutations", () => ({
  useTaskUpdate: () => ({ isPending: false, mutate: () => {} }),
  useTasksMutation: () => ({ isPending: false, error: null, mutate: () => {}, reset: () => {} }),
}));
await mock.module("@/queries/context/notifications/mutations", () => ({
  useReadRecordNotifications: () => {},
}));
await mock.module("@/components/feedback/unsaved/unsaved-drafts-context", () => ({
  useRegisterDraft: () => {},
}));
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: () => null,
}));
await mock.module("../archive/archive-actions", () => ({
  archivedByName: () => undefined,
  useTaskArchive: () => ({ pendingId: null, archive: () => {}, restore: () => {} }),
}));
await mock.module("../editor/task-form", () => ({
  TaskEditForm: () => <Input aria-label="Task draft" defaultValue="Draft" />,
}));
await mock.module("./task-properties", () => ({ TaskProperties: () => null }));
await mock.module("./actions/task-actions", () => ({ TaskActions: () => null }));
await mock.module("./task-blockers", () => ({ TaskBlockers: () => null }));
await mock.module("./task-subtasks", () => ({ TaskSubtasks: () => null }));
await mock.module("@/components/context/references/task-context", () => ({
  TaskContext: () => null,
}));
await mock.module("@/components/context/discussions/record-discussion", () => ({
  RecordDiscussion: () => null,
}));
await mock.module("@/components/attachments/record-attachments", () => ({
  RecordAttachments: () => null,
}));
await mock.module("@/queries/files/attachments", () => ({
  taskSourceAttachmentsOptions: () => ({
    queryKey: ["source"],
    queryFn: async () => ({ source: null, attachments: [] }),
  }),
}));
await mock.module("@/components/records/detail/record-detail-layout", () => ({
  RecordDetailLayout: ({
    children,
    headerTitle,
    title,
    tools,
  }: {
    children: ReactNode;
    headerTitle: ReactNode;
    title: ReactNode;
    tools: { menu: ReactNode };
  }) => (
    <div>
      {headerTitle}
      {tools.menu}
      {title}
      {children}
    </div>
  ),
  RecordDetailLoading: () => <p role="status">Loading details</p>,
  RecordTitle: ({ name }: { name: string }) => <Heading level={2}>{name}</Heading>,
}));
await mock.module("@/components/records/panel/panel-section", () => ({
  PanelSection: ({
    children,
    add,
    actions,
    overlay,
  }: {
    children: ReactNode;
    add: ReactNode;
    actions: ReactNode;
    overlay: ReactNode;
  }) => (
    <section>
      {add}
      {actions}
      {children}
      {overlay}
    </section>
  ),
  PanelAddAction: ({ label, onClick }: { label: string; onClick: () => void }) => (
    <Button onClick={onClick}>{label}</Button>
  ),
}));
await mock.module("@/components/records/related/related-records", () => ({
  RelatedRecords: ({
    records,
    renderActions,
  }: {
    records: { entityId: string; title: string }[];
    renderActions?: (record: { entityId: string; title: string }) => ReactNode;
  }) => (
    <div>
      {records.map((record) => (
        <div key={record.entityId}>
          {record.title}
          {renderActions?.(record)}
        </div>
      ))}
    </div>
  ),
}));
const requests = await import("@/api/tasks/requests");
await mock.module("@/api/tasks/requests", () => ({
  ...requests,
  getTask: async () => ({ ...task, description: "Instructions" }),
  getProjectTasks: async ({ data }: { data: { taskEntityIds: string[] } }) => {
    parentReads.push(data.taskEntityIds);
    return { tasks: [parent], links: [] };
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TaskDetail, TaskDetailContent } = await import("./task-detail");
const { TaskLinks } = await import("../links/task-links");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function setup() {
  loadedProject.mockClear();
  sectionsPending = false;
  parentReads.length = 0;
  detail = {
    project: { entityId: "project", name: "Launch", description: "", taskLabels: [] },
    level: "owner",
    members: [],
    actors: [],
    tasks: [task],
    archivedParents: [],
    archivedCount: 1,
    links: [],
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>
  );
  return { client, wrap };
}

test("an unlisted archived parent loads independently and its breadcrumb opens that parent", async () => {
  const f = setup();
  const select = mock(() => {});
  const ui = render(
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={select} />),
  );
  try {
    await act(settle);
    expect(parentReads).toEqual([["parent"]]);
    fireEvent.click(ui.getByRole("button", { name: "Archived parent" }));
    expect(select).toHaveBeenCalledWith("parent");
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("loading detail sections closes the editor and does not reopen the old draft after loading", async () => {
  const f = setup();
  const tree = () =>
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />);
  const ui = render(tree());
  try {
    await act(settle);
    fireEvent.click(ui.getByRole("button", { name: "Edit task" }));
    fireEvent.change(ui.getByLabelText("Task draft"), { target: { value: "Unsent" } });
    sectionsPending = true;
    ui.rerender(tree());
    expect(ui.queryByLabelText("Task draft")).toBeNull();
    expect(ui.getByRole("status").textContent).toBe("Loading details");
    sectionsPending = false;
    ui.rerender(tree());
    expect(ui.queryByLabelText("Task draft")).toBeNull();
    expect(ui.getByRole("button", { name: "Edit task" })).toBeDefined();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("archived task links retain cached relations but offer no editing until restoration", () => {
  const f = setup();
  const linked = {
    entityId: "other",
    title: "Dependency",
    status: "not_started" as const,
    projectEntityId: "project",
    projectName: "Launch",
  };
  detail.links = [
    {
      id: "link",
      kind: "blocks",
      source: linked,
      target: { ...linked, entityId: task.entityId, title: task.title },
      blocking: true,
    },
  ];
  const ui = render(
    f.wrap(<TaskLinks task={{ ...task, archivedAt: "2026-12-01" }} detail={detail} />),
  );
  try {
    expect(ui.getByText("Dependency")).toBeDefined();
    expect(ui.queryByRole("button", { name: "Link a task" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Unlink Dependency" })).toBeNull();
    ui.rerender(f.wrap(<TaskLinks task={task} detail={detail} />));
    expect(ui.getByText("Dependency")).toBeDefined();
    expect(ui.getAllByRole("button", { name: "Link a task" }).length).toBeGreaterThan(0);
    expect(ui.getByRole("button", { name: "Unlink Dependency" })).toBeDefined();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("task-local inspector content and linked tasks do not load the full project", async () => {
  const f = setup();
  const select = mock(() => {});
  const local = {
    project: detail.project,
    level: detail.level,
    currentActorEntityId: "actor",
    actors: detail.actors,
    tasks: [task, parent],
    links: detail.links,
  };
  const ui = render(
    f.wrap(
      <TaskDetailContent
        detail={local}
        task={task}
        taskId={task.entityId}
        projectEntityId="project"
        visible
        onSelectTask={select}
      />,
    ),
  );
  try {
    await act(settle);
    expect(loadedProject).not.toHaveBeenCalled();
    expect(parentReads).toEqual([]);
    fireEvent.click(ui.getByRole("button", { name: "Archived parent" }));
    expect(select).toHaveBeenCalledWith("parent");
    expect(ui.getByRole("heading", { name: "Child" })).toBeDefined();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});
