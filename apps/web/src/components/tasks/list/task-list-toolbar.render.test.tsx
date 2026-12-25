import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";

import { taskDisplayFields } from "../task-fields";
import type { Task } from "../types";
import { defaultTaskFilters } from "./task-filters";
import { appProviders } from "@/components/test-support";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";
import { ListTodo, Tag } from "lucide-react";

const { ConfiguredTaskList } = await import("../configured/configured-task-list");
const { TaskListToolbar } = await import("./task-list-toolbar");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const Providers = await appProviders();

function configuredList() {
  const projectId = "00000000-0000-4000-8000-000000000010";
  const configuration = standardTaskConfiguration(projectId);
  configuration.revision = 2;
  configuration.catalogRevision = 1;
  configuration.catalog.variants.push({
    id: "00000000-0000-4000-8000-000000000090",
    name: "Issue",
    fields: [],
    lifecycleId: configuration.catalog.lifecycles[0]!.id,
  });
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/tasks"] }),
  });
  const tree = (display: ReturnType<typeof taskDisplayFields>, tasks: Task[] = []) => (
    <Providers>
      <RouterContextProvider router={router}>
        <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
          <ConfiguredTaskList
            display={display}
            configuration={configuration}
            detail={{
              project: { entityId: projectId, name: "Project", description: "", taskLabels: [] },
              level: "owner",
              actors: [],
              members: [],
              tasks,
              archivedParents: [],
              archivedCount: 0,
              links: [],
            }}
            canEdit
            selectedId={null}
            onSelect={() => {}}
          />
        </WorkspaceScopeContext>
      </RouterContextProvider>
    </Providers>
  );
  return { tree, configuration, projectId };
}

test("configured list keeps only the selected status collapsed across remounts", () => {
  const { tree, configuration, projectId } = configuredList();
  const { catalog, catalogRevision: revision } = configuration;
  const states = catalog.lifecycles[0]!.states;
  states.find((state) => state.category === "not_started")!.name = "Queued";
  const task = (title: string, status: Task["status"]): Task => {
    const stateId = states.find((state) => state.category === status)!.id;
    return {
      entityId: crypto.randomUUID(),
      projectEntityId: projectId,
      parentTaskEntityId: null,
      title,
      status,
      priority: "none",
      assigneeActorEntityId: null,
      dueDate: null,
      variants: {
        catalog,
        revision,
        selection: { variantId: catalog.variants[0]!.id, stateId, revision, version: 1 },
        availableStateIds: [stateId],
      },
    };
  };
  const list = tree(taskDisplayFields(() => true), [
    task("Plan release", "not_started"),
    task("Prepare demo", "in_progress"),
  ]);
  const view = render(list);
  expect(view.getByText("Plan release")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: /Queued/, expanded: true }));
  expect(view.queryByText("Plan release")).toBeNull();
  expect(view.getByText("Prepare demo")).toBeDefined();
  view.unmount();

  const restored = render(list);
  expect(restored.queryByText("Plan release")).toBeNull();
  fireEvent.click(restored.getByRole("button", { name: /Queued/, expanded: false }));
  expect(restored.getByText("Plan release")).toBeDefined();
  restored.unmount();
});

test("configured task filters share one Filter popover with all native filter choices", async () => {
  const { tree } = configuredList();
  const view = render(tree(taskDisplayFields(() => true)));
  expect(view.getAllByRole("button", { name: "Filter" })).toHaveLength(1);
  fireEvent.click(view.getByRole("button", { name: "Filter" }));
  for (const name of ["Scope", "Labels", "Assignee", "Type", "Status"])
    expect(await view.findByRole("option", { name })).toBeDefined();
  view.rerender(tree(taskDisplayFields(() => false)));
  expect(view.getByRole("option", { name: "Type" })).toBeDefined();
  for (const name of ["Scope", "Assignee", "Status"])
    expect(view.queryByRole("option", { name })).toBeNull();
  view.unmount();
});

test("combined task filters retain other selections and clear together without resetting search or sort", () => {
  const onChange = mock();
  const onConfigurationChange = mock();
  const filters = {
    ...defaultTaskFilters,
    query: "release",
    sort: "title" as const,
    scope: "blocked" as const,
    assignee: "unassigned",
    labelIds: ["bug"],
  };
  const value = {
    type: { operator: "is" as const, values: ["issue"] },
    state: { operator: "is" as const, values: ["ready"] },
  };
  const view = render(
    <Providers>
      <TaskListToolbar
        filters={filters}
        onChange={onChange}
        assignees={[]}
        labels={[{ id: "bug", name: "Bug", color: "#000000" }]}
        filtered
        shown={0}
        total={3}
        viewControl={null}
        configurationFilters={{
          fields: [
            {
              id: "type",
              label: "Type",
              kind: "option",
              icon: Tag,
              multiple: true,
              options: [{ value: "issue", label: "Issue" }],
            },
            {
              id: "state",
              label: "Status",
              kind: "option",
              icon: ListTodo,
              multiple: true,
              options: [{ value: "ready", label: "Ready" }],
            },
          ],
          value,
          onChange: onConfigurationChange,
        }}
      />
    </Providers>,
  );
  fireEvent.click(view.getByRole("button", { name: "Remove Type filter" }));
  expect(onChange).toHaveBeenLastCalledWith(filters);
  expect(onConfigurationChange).toHaveBeenLastCalledWith({ state: value.state });

  fireEvent.click(view.getByRole("button", { name: "Remove Scope filter" }));
  expect(onChange).toHaveBeenLastCalledWith({ ...filters, scope: "all" });
  expect(onConfigurationChange).toHaveBeenLastCalledWith(value);

  fireEvent.click(view.getByRole("button", { name: "Clear filters" }));
  expect(onChange).toHaveBeenLastCalledWith({
    ...defaultTaskFilters,
    query: "release",
    sort: "title",
  });
  expect(onConfigurationChange).toHaveBeenLastCalledWith({});
  view.unmount();
});
