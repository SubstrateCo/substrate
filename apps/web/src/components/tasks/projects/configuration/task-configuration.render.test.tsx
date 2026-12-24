import "@/components/test-support";
import {
  projectTaskConfiguration,
  publishProjectTaskConfiguration,
  standardTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TooltipProvider } from "@/components/ui/tooltip";
import { queryKeys } from "@/queries/keys";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const projectEntityId = crypto.randomUUID();
const organizationId = "org";
const identity = { organizationId, userId: "user" };
const publish = mock(
  async (
    ...args: Parameters<typeof import("@/api/tasks/configuration").publishTaskConfiguration>
  ) => ({
    ...standardTaskConfiguration(projectEntityId),
    ...args[2],
    canEdit: true,
  }),
);
await mock.module("@/api/tasks/configuration", () => ({ publishTaskConfiguration: publish }));
const read = mock(async () => ({
  objectKey: "task",
  schemaVersion: 0,
  fields: [{ id: "custom", label: "Hidden estimate", kind: "extension", retired: true }],
}));
await mock.module("@/api/objects", () => ({
  loadFieldManagement: read,
  loadFieldAvailability: async () => ({ objectKey: "task", fields: [], schemaVersion: 0 }),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => identity,
}));
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: () => null,
}));
const { TaskConfiguration } = await import("./task-configuration");

test("saving project fields preserves hidden definitions and excludes lookup discovery metadata", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const relation = {
    id: crypto.randomUUID(),
    name: "Client",
    type: "relation",
    target: "company",
    multiple: false,
  } as const;
  const lookup = {
    id: crypto.randomUUID(),
    name: "Site",
    type: "lookup",
    referenceFieldId: relation.id,
    targetFieldId: "website",
  } as const;
  const saved = projectTaskConfiguration.parse({
    ...standardTaskConfiguration(projectEntityId),
    fields: [relation, lookup],
    lookupTargets: [
      { referenceFieldId: relation.id, fields: [{ id: "website", label: "Website" }] },
    ],
    canEdit: true,
  });
  client.setQueryData(queryKeys.organizationSummary(organizationId), {
    id: organizationId,
    role: "admin",
  });
  client.setQueryData(queryKeys.taskConfiguration(organizationId, projectEntityId), saved);
  client.setQueryData(queryKeys.project(organizationId, projectEntityId), {
    level: "owner",
    project: { entityId: projectEntityId, name: "Launch" },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TaskConfiguration
          organizationId={organizationId}
          projectEntityId={projectEntityId}
          section="fields"
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    await view.findByRole("button", { name: "Restore Hidden estimate" });
    expect(view.queryByText("Client")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    fireEvent.keyDown(view.getByLabelText("Field type"), { key: "ArrowDown" });
    fireEvent.click(view.getByRole("option", { name: "People" }));
    const key = queryKeys.taskConfiguration(organizationId, projectEntityId);
    await act(async () => {
      client.setQueryData(key, { ...saved, fields: [relation], lookupTargets: [] });
    });
    await view.findByText(/Configuration changed elsewhere/);
    expect(view.getByRole("button", { name: "Save" }).matches(":disabled")).toBe(true);
    await act(async () => {
      client.setQueryData(key, saved);
    });
    await waitFor(() => expect(view.queryByText(/Configuration changed elsewhere/)).toBeNull());
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    const input = publishProjectTaskConfiguration.parse(publish.mock.calls[0]![2]);
    expect(input.fields).toEqual([
      relation,
      lookup,
      { id: expect.any(String), name: "New field", type: "people", multiple: false },
    ]);
    expect(input.catalog.variants[0]!.fields).toEqual([{ fieldId: input.fields[2]!.id }]);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("only an admin who owns the open project can manage its saved fields outside a draft", async () => {
  read.mockClear();
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const organization = queryKeys.organizationSummary(organizationId);
  const configuration = queryKeys.taskConfiguration(organizationId, projectEntityId);
  const saved = standardTaskConfiguration(projectEntityId);
  client.setQueryData(organization, { id: organizationId, role: "member" });
  client.setQueryData(configuration, { ...saved, canEdit: true });
  client.setQueryData(queryKeys.project(organizationId, projectEntityId), {
    level: "owner",
    project: { entityId: projectEntityId, name: "Launch" },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TaskConfiguration
          organizationId={organizationId}
          projectEntityId={projectEntityId}
          section="fields"
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(await view.findByText("No custom fields yet.")).toBeTruthy();
    expect(view.queryByText("Hidden estimate")).toBeNull();
    await act(async () => {
      client.setQueryData(configuration, { ...saved, canEdit: false });
      client.setQueryData(organization, { id: organizationId, role: "admin" });
    });
    await waitFor(() => expect(view.getByText(/cannot change it/)).toBeTruthy());
    expect(read).not.toHaveBeenCalled();
    await act(async () => {
      client.setQueryData(configuration, { ...saved, canEdit: true });
    });
    expect(await view.findByRole("button", { name: "Restore Hidden estimate" })).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    expect(view.getByText(/Save or discard/)).toBeTruthy();
    expect(view.queryByText("Hidden estimate")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});
