import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { TooltipProvider } from "@/components/ui/tooltip";
import { queryKeys } from "@/queries/keys";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const projectEntityId = crypto.randomUUID();
const organizationId = "org";
const identity = { organizationId, userId: "user" };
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

test("only an admin who owns the open project can manage its saved fields outside a draft", async () => {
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
