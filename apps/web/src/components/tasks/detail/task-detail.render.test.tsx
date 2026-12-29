import "@/components/test-support";
import type { RelationValues } from "@substrate/contracts/objects/relations";
import {
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import type { ComponentProps, ReactNode } from "react";

import type { ProjectDetail, Task } from "../types";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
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
let configuration: ProjectTaskConfiguration | undefined;
const retired = new Set<string>();
const loadRelations = mock(async (): Promise<RelationValues> => ({
  schemaVersion: 1,
  version: 1,
  fields: [],
  values: {},
}));
await mock.module("@/api/relation-values", () => ({ loadRelationValues: loadRelations }));
await mock.module("@/queries/objects/availability", () => ({
  useFieldAvailability: ({ projectEntityId }: { projectEntityId: string }) => ({
    status: "ready",
    supports: (id: string) => projectEntityId === "project" && !retired.has(id),
  }),
}));
const parentReads: string[][] = [];
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useNavigate: () => () => {},
}));
await mock.module("@/queries/tasks/use-project", () => ({
  useLoadedProject: loadedProject,
  useProject: () => ({
    resource: { data: { ...detail, currentActorEntityId: "actor" } },
    query: {},
    capabilities: { canEdit: false },
  }),
}));
await mock.module("@/queries/tasks/use-task-configuration", () => ({
  useTaskConfiguration: () => ({ data: configuration }),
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
  useProjectRestore: () => ({ pendingId: null, restore: () => {} }),
}));
await mock.module("../editor/task-form", () => ({
  TaskEditForm: () => <Input aria-label="Task draft" defaultValue="Draft" />,
}));
await mock.module("./task-properties", () => ({
  TaskProperties: ({ status, items }: { status?: ReactNode; items?: string[] }) =>
    !items || items.includes("status") ? (status ?? <span>Native task status</span>) : null,
}));
await mock.module("./actions/task-actions", () => ({ TaskActions: () => null }));
await mock.module("./task-blockers", () => ({ TaskBlockers: () => null }));
await mock.module("./task-subtasks", () => ({ TaskSubtasks: () => null }));
await mock.module("@/components/discussions/work-discussions", () => ({
  WorkDiscussions: () => null,
}));
await mock.module("@/components/records/activity/record-activity", () => ({
  RecordActivity: () => null,
}));
await mock.module("@/components/records/related/related-panel", () => ({
  RelatedPanel: () => null,
}));
await mock.module("@/components/discussions/record-discussion", () => ({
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
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const { TaskDetailContent } = await import("./task-detail");
function TaskDetail(props: Omit<ComponentProps<typeof TaskDetailContent>, "detail" | "task">) {
  return (
    <TaskDetailContent
      {...props}
      detail={{ ...detail, currentActorEntityId: "actor" }}
      task={task}
    />
  );
}
const { TaskLinks } = await import("../links/task-links");
await mock.module("../list/task-list", () => ({ TaskList: () => null }));
await mock.module("../archive/archived-task-list", () => ({
  ArchivedTaskList: () => null,
  ArchivedNotice: () => null,
}));
await mock.module("../projects/configuration/project-settings", () => ({
  ProjectSettings: () => null,
}));
await mock.module("../projects/sharing/project-sharing", () => ({ ProjectSharing: () => null }));
await mock.module("@/components/layout/sheet/use-panel-return", () => ({
  usePanelReturn: () => () => {},
}));
await mock.module("@/components/feedback/unsaved/unsaved-drafts", () => ({
  UnsavedDraftsProvider: ({ children }: { children: ReactNode }) => children,
}));
const { ProjectPane } = await import("../projects/project-pane");
const { PageLayout } = await import("@/components/layout/page-layout");
const { queryKeys } = await import("@/queries/keys");
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
function setup() {
  retired.clear();
  loadedProject.mockClear();
  sectionsPending = false;
  configuration = undefined;
  delete task.variants;
  delete task.extensions;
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
      <TooltipProvider>
        <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
          {children}
        </WorkspaceScopeContext>
      </TooltipProvider>
    </QueryClientProvider>
  );
  return { client, wrap };
}

test("retiring fields removes stale task detail values and controls from a configured layout", async () => {
  const f = setup();
  configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  configuration.revision = 1;
  configuration.fields = [{ id: "estimate", name: "Estimate", type: "number" }];
  task.extensions = { schemaVersion: 1, version: 1, values: { estimate: 12 } };
  const tree = () =>
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />);
  const ui = render(tree());
  try {
    await act(settle);
    expect(ui.getByText("Instructions")).toBeDefined();
    expect(ui.getByDisplayValue("12")).toBeDefined();
    fireEvent.change(ui.getByLabelText("Estimate"), { target: { value: "24" } });
    ui.rerender(tree());
    expect(ui.getByDisplayValue("24")).toBeDefined();
    expect(ui.getByText("Native task status")).toBeDefined();
    for (const field of ["description", "estimate", "status", "parentTaskEntityId"])
      retired.add(field);
    ui.rerender(tree());
    expect(ui.queryByText("Instructions")).toBeNull();
    expect(ui.queryByLabelText("Estimate")).toBeNull();
    expect(ui.queryByText("Native task status")).toBeNull();
    expect(ui.queryByText("Archived parent")).toBeNull();
    expect(ui.getByRole("heading", { name: "Child" })).toBeDefined();
    retired.clear();
    ui.rerender(tree());
    expect(ui.getByDisplayValue("24")).toBeDefined();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("project pane passes the resolved task through transitions with one task selection observer", async () => {
  const f = setup();
  const key = queryKeys.projectTask("org", "project", task.entityId);
  const tree = (taskId?: string) =>
    f.wrap(
      <PageLayout id="tasks" aria-label="Tasks">
        <ProjectPane projectEntityId="project" taskId={taskId} tab="tasks" />
      </PageLayout>,
    );
  const ui = render(tree(task.entityId));
  try {
    await ui.findByRole("heading", { name: "Child" });
    expect(f.client.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount()).toBe(
      1,
    );
    expect(loadedProject).not.toHaveBeenCalled();
    const archived = { ...task, title: "Archived child", archivedAt: "2026-12-01" };
    act(() => {
      f.client.setQueryData(key, archived);
    });
    detail = { ...detail, tasks: [] };
    ui.rerender(tree(task.entityId));
    await ui.findByRole("heading", { name: "Archived child" });
    expect(ui.queryByRole("button", { name: "Edit task" })).toBeNull();
    detail = { ...detail, tasks: [{ ...task, title: "Restored child" }] };
    ui.rerender(tree(task.entityId));
    await ui.findByRole("heading", { name: "Restored child" });
    expect(ui.getByRole("button", { name: "Edit task" })).toBeDefined();
    ui.rerender(tree());
    expect(ui.queryByRole("heading", { name: "Restored child" })).toBeNull();
    ui.rerender(tree(task.entityId));
    await ui.findByRole("heading", { name: "Restored child" });
    expect(f.client.getQueryCache().find({ queryKey: key, exact: true })?.getObserversCount()).toBe(
      1,
    );
    ui.rerender(tree());
    const missing = Promise.withResolvers<Task | null>();
    const missingRead = f.client.query({
      queryKey: queryKeys.projectTask("org", "project", "missing"),
      queryFn: () => missing.promise,
    });
    ui.rerender(tree("missing"));
    expect(ui.getByRole("status", { name: "Loading task" })).toBeDefined();
    await act(async () => {
      missing.resolve(null);
      await missingRead;
    });
    await ui.findByText("Task unavailable");
    expect(ui.queryByRole("heading", { name: "Restored child" })).toBeNull();
    ui.rerender(tree());
    const failed = Promise.withResolvers<Task | null>();
    const failedRead = f.client
      .query({
        queryKey: queryKeys.projectTask("org", "project", "failed"),
        queryFn: () => failed.promise,
      })
      .catch(() => {});
    ui.rerender(tree("failed"));
    await act(async () => {
      failed.reject(new Error("Offline"));
      await failedRead;
    });
    await ui.findByText("Couldn’t load task");
    expect(ui.getByRole("button", { name: "Try again" })).toBeDefined();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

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
    f.wrap(<TaskLinks showStatus task={{ ...task, archivedAt: "2026-12-01" }} detail={detail} />),
  );
  try {
    expect(ui.getByText("Dependency")).toBeDefined();
    expect(ui.queryByRole("button", { name: "Link a task" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Unlink Dependency" })).toBeNull();
    ui.rerender(f.wrap(<TaskLinks showStatus task={task} detail={detail} />));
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

test("implicit task configuration retains the original sheet until a custom layout is published", async () => {
  const f = setup();
  const tree = () =>
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />);
  const ui = render(tree());
  try {
    await act(settle);
    configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
    configuration.layouts[0]!.sections[0]!.name = "Configured fields";
    ui.rerender(tree());
    expect(ui.queryByRole("button", { name: "Configured fields" })).toBeNull();
    expect(ui.getByText("Instructions")).toBeDefined();
    configuration = { ...configuration, revision: 1 };
    ui.rerender(tree());
    expect(ui.getByRole("button", { name: "Configured fields" })).toBeDefined();
    expect(ui.getByText("Instructions")).toBeDefined();
    configuration = {
      ...configuration,
      layouts: configuration.layouts.map((layout) => ({
        ...layout,
        sections: layout.sections.map((section) => ({ ...section, name: "Live fields" })),
      })),
    };
    ui.rerender(tree());
    expect(ui.getByRole("button", { name: "Live fields" })).toBeDefined();
    expect(ui.queryByRole("button", { name: "Configured fields" })).toBeNull();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("an inspector awaiting updated workflow metadata cannot fall back to native status", async () => {
  const f = setup();
  configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  configuration.revision = 2;
  configuration.catalogRevision = 2;
  const ui = render(
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />),
  );
  try {
    await act(settle);
    expect(ui.getByRole("heading", { name: "Child" })).toBeDefined();
    expect(ui.queryByText("Native task status")).toBeNull();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("a layout-only revision keeps native status and hides type-specific fields without membership", async () => {
  const f = setup();
  configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  configuration.revision = 1;
  configuration.fields = [
    { id: "global", name: "Global field", type: "text" },
    { id: "restricted", name: "Restricted field", type: "text" },
  ];
  configuration.catalog.variants[0]!.fields = [{ fieldId: "restricted" }];
  configuration.layouts[0]!.sections[0]!.items.push("global", "restricted");
  task.variants = { catalog: configuration.catalog, revision: 1, availableStateIds: [] };
  task.extensions = { schemaVersion: 1, version: 0, values: {} };
  const ui = render(
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />),
  );
  try {
    await act(settle);
    expect(ui.getByText("Native task status")).toBeDefined();
    expect(ui.getByLabelText("Global field")).toBeDefined();
    expect(ui.queryByText("Restricted field")).toBeNull();
    expect(ui.queryByText("Not started")).toBeNull();
  } finally {
    ui.unmount();
    f.client.clear();
  }
});

test("task layout places a lookup once, suppresses retired fields and hides other task types", async () => {
  const f = setup();
  configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  configuration.revision = 1;
  const fields = ["placed", "restricted", "removed", "fallback", "other"].map((id) => ({
    id,
    name: `Lookup ${id}`,
    type: "lookup" as const,
    referenceFieldId: "related",
    targetFieldId: "title",
  }));
  configuration.fields = fields.slice(0, 3);
  configuration.catalog.variants[0]!.fields = [{ fieldId: "restricted" }, { fieldId: "other" }];
  configuration.layouts[0]!.sections[0]!.items = ["placed", "removed", "restricted"];
  retired.add("removed");
  task.variants = { catalog: configuration.catalog, revision: 1, availableStateIds: [] };
  loadRelations.mockResolvedValueOnce({
    schemaVersion: 1,
    version: 1,
    fields,
    values: Object.fromEntries(
      fields.map((field) => [field.id, { type: "lookup", values: [field.id] }]),
    ),
  });
  const ui = render(
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />),
  );
  try {
    expect(await ui.findByText("placed")).toBeTruthy();
    expect(ui.getByText("fallback")).toBeDefined();
    expect(ui.queryByText("other")).toBeNull();
    expect(ui.queryByText("restricted")).toBeNull();
    expect(ui.queryByText("removed")).toBeNull();
    expect(ui.queryByRole("spinbutton", { name: "Lookup placed" })).toBeNull();
  } finally {
    retired.delete("removed");
    ui.unmount();
    f.client.clear();
  }
});

test("task sheet field order survives reload without replacing explicit layout order", async () => {
  const f = setup();
  configuration = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  configuration.revision = 1;
  configuration.fields = [
    { id: "first", name: "First field", type: "text" },
    { id: "zulu", name: "Zulu shared", type: "text" },
    { id: "placed", name: "Placed field", type: "text" },
    { id: "second", name: "Second field", type: "text" },
    { id: "alpha", name: "Alpha shared", type: "text" },
  ];
  const variant = configuration.catalog.variants[0]!;
  let membershipReads = 0;
  variant.fields = ["second", "first", "placed"].map((id) => ({
    get fieldId() {
      membershipReads++;
      return id;
    },
  }));
  configuration.layouts[0]!.sections[0]!.items = ["placed"];
  task.variants = {
    catalog: configuration.catalog,
    revision: 1,
    selection: { variantId: variant.id, revision: 1, version: 0 },
    availableStateIds: [],
  };
  task.extensions = { schemaVersion: 1, version: 0, values: {} };
  const tree = () =>
    f.wrap(<TaskDetail projectEntityId="project" taskId="child" visible onSelectTask={() => {}} />);
  const ui = render(tree());
  const names = ["Placed field", "Second field", "First field", "Alpha shared", "Zulu shared"];
  const order = () =>
    ui
      .getAllByRole("textbox")
      .map((input) => input.getAttribute("aria-label"))
      .filter((name) => name && names.includes(name));
  try {
    await act(settle);
    expect(order()).toEqual(names);
    configuration = { ...configuration, fields: configuration.fields.toReversed() };
    membershipReads = 0;
    ui.rerender(tree());
    expect(order()).toEqual(names);
    expect(membershipReads).toBeLessThanOrEqual(2 * variant.fields.length);
    expect(configuration.layouts[0]!.sections[0]!.items).toEqual(["placed"]);
  } finally {
    ui.unmount();
    f.client.clear();
  }
});
