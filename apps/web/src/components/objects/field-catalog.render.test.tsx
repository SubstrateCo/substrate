import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";
import type {
  FieldAvailabilityInput,
  FieldManagement,
} from "@substrate/contracts/objects/availability";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const identity = { organizationId: "org", userId: "user" };
const scope = { objectKey: "task" as const, projectEntityId: "project" };
const field = { id: "custom", label: "Estimate", kind: "extension" as const, retired: false };
const catalog = { objectKey: "task" as const, schemaVersion: 7, fields: [field] };
type Requests = typeof import("@/api/objects");
const load = mock(
  async (_input: Parameters<Requests["loadFieldManagement"]>[0]): Promise<FieldManagement> =>
    catalog,
);
const change = mock(async (_input: Parameters<Requests["changeFieldAvailability"]>[0]) => ({}));
await mock.module("@/api/objects", () => ({
  loadFieldManagement: load,
  changeFieldAvailability: change,
}));
const { FieldCatalog } = await import("./field-catalog");
const { fieldManagementOptions } = await import("@/queries/objects/management");
const { fieldAvailabilityOptions } = await import("@/queries/objects/availability");
const { WorkspaceFieldSettings } = await import("./field-settings");
const { queryKeys } = await import("@/queries/keys");
const { AppsContext } = await import("@/components/workspace/apps/organization-apps-context");

test("workspace settings remove admin controls on a role downgrade", async () => {
  const client = new QueryClient();
  const key = queryKeys.organizationSummary(identity.organizationId);
  const organization = { id: "org", name: "Acme", role: "admin" };
  client.setQueryData(key, organization);
  const view = render(
    <QueryClientProvider client={client}>
      <AppsContext.Provider
        value={{
          ready: true,
          entityEnabled: () => true,
          enabled: () => true,
          error: null,
          retry: mock(),
        }}
      >
        <WorkspaceFieldSettings {...identity} />
      </AppsContext.Provider>
    </QueryClientProvider>,
  );
  try {
    load.mockResolvedValueOnce({ ...catalog, fields: [{ ...field, retired: true }] });
    fireEvent.keyDown(view.getByRole("combobox", { name: "Record type" }), { key: "Enter" });
    const menu = within(await view.findByRole("listbox"));
    expect(menu.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Tasks",
      "Projects",
      "Contacts",
      "Companies",
      "Interactions",
    ]);
    fireEvent.keyDown(menu.getByRole("option", { name: "Tasks" }), { key: "Enter" });
    fireEvent.click(await view.findByRole("button", { name: "Restore Estimate" }));
    expect(view.getByRole("dialog").textContent).toContain("Acme");
    await act(async () => {
      client.setQueryData(key, { ...organization, role: "member" });
    });
    await waitFor(() => expect(view.queryByRole("combobox", { name: "Record type" })).toBeNull());
    expect(view.queryByRole("dialog")).toBeNull();
    expect(view.queryByText("Estimate")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

function mount(target: FieldAvailabilityInput = scope) {
  load.mockClear();
  change.mockClear();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <FieldCatalog identity={identity} scope={target} scopeName="Launch" />
    </QueryClientProvider>,
  );
  return { client, view };
}

test("workspace restore sends only the selected field and version, without a project or record values", async () => {
  const website = { id: "website", label: "Website", kind: "native" as const, retired: true };
  load.mockResolvedValueOnce({ objectKey: "company", schemaVersion: 3, fields: [website] });
  const { client, view } = mount({ objectKey: "company" });
  try {
    fireEvent.click(await view.findByRole("button", { name: "Restore Website" }));
    const dialog = within(view.getByRole("dialog"));
    expect(dialog.getByText(/all companies in workspace/).textContent).toContain("saved values");
    expect(change).not.toHaveBeenCalled();
    load.mockResolvedValueOnce({
      objectKey: "company",
      schemaVersion: 4,
      fields: [{ ...website, retired: false }],
    });
    fireEvent.click(dialog.getByRole("button", { name: "Restore field" }));
    expect(await view.findByRole("button", { name: "Remove Website" })).toBeTruthy();
    expect(change.mock.calls[0]?.[0].data).toEqual({
      organizationId: "org",
      objectKey: "company",
      fieldId: "website",
      action: "restore",
      expectedSchemaVersion: 3,
    });
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a stale version refreshes the field list without replaying the removal", async () => {
  const { client, view } = mount();
  try {
    fireEvent.click(await view.findByRole("button", { name: "Remove Estimate" }));
    change.mockRejectedValueOnce(new ApiError("CONFLICT", "Schema changed", 409));
    load.mockResolvedValueOnce({
      ...catalog,
      schemaVersion: 8,
      fields: [{ ...field, retired: true }],
    });
    fireEvent.click(view.getByRole("button", { name: "Remove field" }));
    expect((await view.findByRole("alert")).textContent).toContain("changed");
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    expect(view.getByRole("button", { name: "Restore Estimate" })).toBeTruthy();
    expect(change).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("an admin removal refreshes only the affected project catalog and availability", async () => {
  const { client, view } = mount();
  const target = { ...scope, ...identity };
  const active = fieldAvailabilityOptions(target).queryKey;
  const other = fieldManagementOptions({ ...target, projectEntityId: "another" }).queryKey;
  const availability = { objectKey: "task" as const, schemaVersion: 7, fields: [] };
  client.setQueryData(active, availability);
  client.setQueryData(other, catalog);
  try {
    fireEvent.click(await view.findByRole("button", { name: "Remove Estimate" }));
    load.mockResolvedValueOnce({
      ...catalog,
      schemaVersion: 8,
      fields: [{ ...field, retired: true }],
    });
    fireEvent.click(within(view.getByRole("dialog")).getByRole("button", { name: "Remove field" }));
    expect(await view.findByRole("button", { name: "Restore Estimate" })).toBeTruthy();
    expect(change.mock.calls[0]?.[0]).toEqual({
      data: {
        ...scope,
        organizationId: "org",
        fieldId: "custom",
        action: "retire",
        expectedSchemaVersion: 7,
      },
    });
    expect(client.getQueryState(active)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a dependency conflict refreshes management and blocks resubmission until review", async () => {
  const { client, view } = mount();
  try {
    change.mockRejectedValueOnce(
      new ApiError("CONFLICT", "Private detail", 409, {
        userMessage: "A workflow requires this field.",
      }),
    );
    fireEvent.click(await view.findByRole("button", { name: "Remove Estimate" }));
    fireEvent.click(view.getByRole("button", { name: "Remove field" }));
    expect((await view.findByRole("alert")).textContent).toContain(
      "A workflow requires this field.",
    );
    expect(load).toHaveBeenCalledTimes(2);
    fireEvent.click(view.getByRole("button", { name: "Remove field" }));
    expect(change).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
  }
});

test("an access failure hides cached retired field names and actions", async () => {
  load.mockResolvedValueOnce({ ...catalog, fields: [{ ...field, retired: true }] });
  const { client, view } = mount();
  try {
    expect(await view.findByRole("button", { name: "Restore Estimate" })).toBeTruthy();
    load.mockRejectedValueOnce(new ApiError("FORBIDDEN", "Denied", 403));
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(view.getByRole("alert").textContent).toContain("unavailable"));
    expect(view.queryByText("Estimate")).toBeNull();
    expect(view.queryByRole("button", { name: "Restore Estimate" })).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});
