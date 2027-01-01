import type { FieldAvailability } from "@substrate/contracts/objects/availability";

import type { ReactNode } from "react";

import type { ProjectDetail, ProjectTab } from "../types";
import { appProviders } from "@/components/test-support";
import { beforeEach, expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
let detail: ProjectDetail | undefined;
let canEdit = true;
let archiveField = true;
let descriptionAvailable = true;
const readFields = mock(async (): Promise<FieldAvailability> => ({
  objectKey: "project",
  schemaVersion: 1,
  fields: [
    "name",
    ...(descriptionAvailable ? ["description"] : []),
    ...(archiveField ? ["archivedByActorEntityId"] : []),
  ].map((id) => ({ id, operations: ["read", "write"] })),
}));
await mock.module("@/api/objects", () => ({ loadFieldAvailability: readFields }));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
}));
await mock.module("@/queries/tasks/use-project", () => ({
  useProject: () => ({
    resource: detail ? { status: "ready", data: detail } : { status: "loading" },
    query: { refetch: () => {} },
    capabilities: { canEdit, canArchive: canEdit, canDelete: false },
  }),
}));
await mock.module("@/queries/tasks/use-project-task", () => ({
  useProjectTask: () => undefined,
}));
await mock.module("@/components/layout/sheet/use-panel-return", () => ({
  usePanelReturn: () => () => {},
}));
await mock.module("@/components/layout/page-layout", () => ({
  PageContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PageBody: ({ children, header }: { children: ReactNode; header: ReactNode }) => (
    <div>
      {header}
      {children}
    </div>
  ),
}));
await mock.module("@/components/layout/page-layout/page-header", () => ({
  PageHeader: () => null,
}));
await mock.module("../archive/archive-actions", () => ({
  archivedByName: () => "Sam",
  useProjectRestore: () => ({ pendingId: null, restore: () => {} }),
}));
await mock.module("../archive/archived-task-list", () => ({
  ArchivedTaskList: () => null,
  ArchivedNotice: ({ archivedBy }: { archivedBy?: string }) => (
    <p>Archived{archivedBy ? ` by ${archivedBy}` : ""}</p>
  ),
}));
await mock.module("../detail/task-detail", () => ({
  TaskDetailContent: () => null,
  TaskSheet: () => null,
}));
await mock.module("../detail/task-record-sheet", () => ({ OpenedTaskState: () => null }));
await mock.module("../editor/task-form", () => ({ TaskCreateForm: () => null }));
await mock.module("../list/task-list", () => ({ TaskList: () => <p>Project tasks</p> }));
await mock.module("./configuration/project-settings", () => ({
  ProjectSettings: ({ children }: { children: ReactNode }) => children,
}));
await mock.module("./sharing/project-sharing", () => ({ ProjectSharing: () => null }));
await mock.module("@/components/discussions/work-discussions", () => ({
  WorkDiscussions: () => null,
}));
await mock.module("@/components/objects/record-field-values", () => ({
  RecordFieldValues: () => null,
}));
await mock.module("@/components/settings/profile/picture-settings", () => ({
  PictureSettings: () => null,
}));
await mock.module("@/queries/files/mutations", () => ({
  usePictureMutations: () => ({ upload: {}, remove: {} }),
}));
const mutate = mock();
await mock.module("@/queries/tasks/mutations", () => ({
  useTasksMutation: () => ({ mutate, isPending: false }),
}));
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: () => null,
}));
const { ProjectPane } = await import("./project-pane");
const { fieldAvailabilityOptions } = await import("@/queries/objects/availability");

function project(id = "project", archived = false): ProjectDetail {
  return {
    project: {
      entityId: id,
      name: id === "project" ? "Launch" : "Other",
      description: "Original",
      archivedAt: archived ? "2026-12-01" : null,
      archivedByActorEntityId: archived ? "sam" : null,
    },
    level: "edit",
    members: [],
    actors: [],
    tasks: [],
    archivedParents: [],
    archivedCount: 0,
    links: [],
  };
}

async function pane(tab: ProjectTab = "tasks") {
  const Providers = await appProviders({ scope: { organizationId: "org", userId: "user" } });
  const node = (next: ProjectTab, id = "project") => (
    <Providers>
      <ProjectPane projectEntityId={id} tab={next} />
    </Providers>
  );
  const ui = render(node(tab));
  return {
    ui,
    client: Providers.client,
    show: (next: ProjectTab, id?: string) => ui.rerender(node(next, id)),
  };
}

beforeEach(() => {
  detail = project();
  canEdit = true;
  archiveField = true;
  descriptionAvailable = true;
  readFields.mockClear();
  mutate.mockClear();
});

test("active projects defer field reads until Settings, preserve drafts across tabs, and reset per project", async () => {
  const { ui, client, show } = await pane();
  try {
    await act(async () => {});
    expect(ui.getByText("Project tasks")).toBeDefined();
    expect(readFields).not.toHaveBeenCalled();
    show("settings");
    const description = await ui.findByRole("textbox", { name: "Project description" });
    expect(readFields).toHaveBeenCalledTimes(1);
    fireEvent.change(description, { target: { value: "Unsent draft" } });
    show("tasks");
    show("discussions");
    show("settings");
    expect(ui.getByRole("textbox", { name: "Project description" })).toHaveProperty(
      "value",
      "Unsent draft",
    );
    expect(readFields).toHaveBeenCalledTimes(1);
    fireEvent.submit(ui.getByRole("form", { name: "Project details" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      action: "updateProject",
      organizationId: "org",
      projectEntityId: "project",
      description: "Unsent draft",
    });
    detail = project("other");
    show("tasks", "other");
    expect(ui.queryByDisplayValue("Unsent draft")).toBeNull();
    expect(ui.queryByRole("textbox", { name: "Project name", hidden: true })).toBeNull();
    show("settings", "other");
    expect(await ui.findByRole("textbox", { name: "Project name" })).toHaveProperty(
      "value",
      "Other",
    );
    fireEvent.change(ui.getByRole("textbox", { name: "Project description" }), {
      target: { value: "Other draft" },
    });
    detail = project();
    show("settings");
    expect(ui.getByRole("textbox", { name: "Project description" })).toHaveProperty(
      "value",
      "Original",
    );
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("Settings deep links mount the editor after loading and access loss removes it", async () => {
  detail = undefined;
  const { ui, client, show } = await pane("settings");
  try {
    await act(async () => {});
    expect(readFields).not.toHaveBeenCalled();
    detail = project();
    show("settings");
    await ui.findByRole("textbox", { name: "Project description" });
    expect(readFields).toHaveBeenCalledTimes(1);
    canEdit = false;
    show("settings");
    expect(ui.queryByRole("form", { name: "Project details" })).toBeNull();
    detail = undefined;
    show("tasks");
    expect(ui.queryByText("Project tasks")).toBeNull();
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("an opened editor still refreshes permissions while its tab is hidden", async () => {
  const { ui, client, show } = await pane("settings");
  try {
    await ui.findByRole("textbox", { name: "Project description" });
    show("tasks");
    descriptionAvailable = false;
    await act(async () => {
      await client.invalidateQueries({
        queryKey: fieldAvailabilityOptions({
          organizationId: "org",
          userId: "user",
          objectKey: "project",
        }).queryKey,
      });
    });
    expect(readFields).toHaveBeenCalledTimes(2);
    show("settings");
    await waitFor(() =>
      expect(ui.queryByRole("textbox", { name: "Project description" })).toBeNull(),
    );
  } finally {
    ui.unmount();
    client.clear();
  }
});

for (const allowed of [true, false]) {
  test(`archived projects load permissions without Settings and ${allowed ? "show" : "hide"} the archiver`, async () => {
    detail = project("project", true);
    canEdit = false;
    archiveField = allowed;
    const { ui, client } = await pane();
    try {
      await waitFor(() => expect(readFields).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(ui.getByText(allowed ? "Archived by Sam" : "Archived")).toBeDefined(),
      );
      expect(ui.queryByRole("form", { name: "Project details" })).toBeNull();
    } finally {
      ui.unmount();
      client.clear();
    }
  });
}
