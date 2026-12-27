import type { ShouldBlockFn } from "@tanstack/react-router";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { fireEvent, render, waitFor } = await import("@testing-library/react");
let descriptionAvailable = true;
let desktop = false;
let guard: ShouldBlockFn | undefined;
let dirty = false;
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => desktop,
}));
await mock.module("@/queries/objects/availability", () => ({
  useFieldAvailability: () => ({
    status: "ready",
    supports: (id: string) => id === "name" || descriptionAvailable,
  }),
}));
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: (props: { shouldBlock?: ShouldBlockFn; dirty: boolean }) => {
    guard = props.shouldBlock;
    dirty = props.dirty;
    return null;
  },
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
const { ProjectForm } = await import("./project-settings");
const { ProjectLabelSettings } = await import("../../labels/project-label-settings");
const Providers = await appProviders({ scope: { organizationId: "org", userId: "user" } });
const project = { entityId: "project", name: "Launch", description: "Original", taskLabels: [] };

test("mobile Back blocks dirty project details while desktop fallback and same-project tabs stay open", () => {
  desktop = false;
  const editor = () => (
    <Providers>
      <ProjectForm project={project} />
    </Providers>
  );
  const view = render(editor());
  const current = {
    routeId: "/_authenticated/_frame/_workspace/tasks/" as const,
    fullPath: "/tasks/" as const,
    pathname: "/tasks/",
    params: {},
    search: { workspaceId: "org", projectId: project.entityId },
  };
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Project name" }), {
      target: { value: "Unsent" },
    });
    expect(dirty).toBe(true);
    expect(
      guard?.({ current, next: { ...current, search: { workspaceId: "org" } }, action: "PUSH" }),
    ).toBe(true);
    expect(guard?.({ current, next: current, action: "PUSH" })).toBe(false);
    desktop = true;
    view.rerender(editor());
    expect(
      guard?.({ current, next: { ...current, search: { workspaceId: "org" } }, action: "PUSH" }),
    ).toBe(false);
  } finally {
    desktop = false;
    view.unmount();
  }
});

test("a retired project description cannot be submitted and its draft returns on restore", async () => {
  mutate.mockClear();
  const editor = () => (
    <Providers>
      <ProjectForm project={project} />
    </Providers>
  );
  const ui = render(editor());
  try {
    fireEvent.change(ui.getByRole("textbox", { name: "Project description" }), {
      target: { value: "Unsent" },
    });
    descriptionAvailable = false;
    ui.rerender(editor());
    expect(ui.queryByRole("textbox", { name: "Project description" })).toBeNull();
    fireEvent.submit(ui.getByRole("form", { name: "Project details" }));
    await ui.findByText(/description is unavailable/);
    expect(mutate).not.toHaveBeenCalled();
    descriptionAvailable = true;
    ui.rerender(editor());
    expect(ui.getByDisplayValue("Unsent")).toBeDefined();
  } finally {
    descriptionAvailable = true;
    ui.unmount();
  }
});

for (const [audience, label] of [
  ["private", /Private/],
  ["workspace_view", /Workspace can view/],
  ["workspace_edit", /Workspace can edit/],
] as const) {
  test(`project creation starts private and submits the selected audience: ${audience}`, async () => {
    mutate.mockClear();
    const view = render(
      <Providers>
        <ProjectForm onClose={() => {}} />
      </Providers>,
    );
    try {
      expect(view.getByRole("radio", { name: /Private/, checked: true })).toBeDefined();
      fireEvent.change(view.getByRole("textbox", { name: "Project name" }), {
        target: { value: "Launch" },
      });
      if (audience !== "private") fireEvent.click(view.getByRole("radio", { name: label }));
      expect(mutate).not.toHaveBeenCalled();
      const confirm = audience === "private" ? "Create project" : "Create and share with workspace";
      fireEvent.click(view.getByRole("button", { name: confirm }));
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      expect(mutate.mock.calls[0]?.[0]).toEqual({
        action: "createProject",
        organizationId: "org",
        name: "Launch",
        description: "",
        audience,
      });
    } finally {
      view.unmount();
    }
  });
}

test("clearing a project description preserves a concurrent rename", async () => {
  mutate.mockClear();
  const editor = (name: string) => (
    <Providers>
      <ProjectForm project={{ ...project, name }} />
    </Providers>
  );
  const view = render(editor(project.name));
  try {
    expect(view.queryByRole("radiogroup", { name: "Project access" })).toBeNull();
    fireEvent.change(view.getByRole("textbox", { name: "Project name" }), {
      target: { value: " Launch " },
    });
    fireEvent.change(view.getByRole("textbox", { name: "Project description" }), {
      target: { value: "" },
    });
    view.rerender(editor("Remote rename"));
    fireEvent.submit(view.getByRole("form", { name: "Project details" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      action: "updateProject",
      organizationId: "org",
      projectEntityId: "project",
      description: "",
    });
  } finally {
    view.unmount();
  }
});

test("adding a label does not resubmit the project's name or description", () => {
  mutate.mockClear();
  const view = render(
    <Providers>
      <ProjectLabelSettings project={project} />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "New label" }));
    fireEvent.change(view.getByRole("textbox", { name: "Label name" }), {
      target: { value: "Bug" },
    });
    fireEvent.click(view.getByRole("button", { name: "Create label" }));
    expect(mutate.mock.calls[0]?.[0]).toEqual({
      action: "updateProject",
      organizationId: "org",
      projectEntityId: "project",
      taskLabelChanges: { add: [{ name: "Bug", color: "#6366f1" }] },
    });
  } finally {
    view.unmount();
  }
});
