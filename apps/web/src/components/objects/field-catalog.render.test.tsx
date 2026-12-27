import "@/components/test-support";
import { ApiError } from "@substrate/contracts/http-result";
import type {
  FieldAvailabilityInput,
  FieldManagement,
} from "@substrate/contracts/objects/availability";
import { createRelationFieldInput } from "@substrate/contracts/objects/relations";
import { organizationId } from "@substrate/contracts/workspace";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor, within } = await import("@testing-library/react");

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
const create = mock(async (_input: Parameters<Requests["createWorkspaceField"]>[0]) => ({
  schemaVersion: 4,
}));
await mock.module("@/api/objects", () => ({
  loadFieldManagement: load,
  changeFieldAvailability: change,
  createWorkspaceField: create,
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
  create.mockClear();
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <AppsContext
        value={{
          ready: true,
          enabled: () => true,
          entityEnabled: (type) => type === "company" || type === "contact",
          error: null,
          retry: mock(),
        }}
      >
        <FieldCatalog identity={identity} scope={target} scopeName="Launch" />
      </AppsContext>
    </QueryClientProvider>,
  );
  return { client, view };
}

test("an empty workspace catalog supports new definitions without project settings or scalar types", async () => {
  const company = { objectKey: "company" as const, schemaVersion: 3, fields: [] };
  load.mockResolvedValueOnce(company);
  const { client, view } = mount({ objectKey: "company" });
  try {
    fireEvent.click(await view.findByRole("button", { name: "New field" }));
    const dialog = within(view.getByRole("dialog"));
    await act(async () =>
      fireEvent.change(dialog.getByLabelText("Field name"), { target: { value: "  Advisors  " } }),
    );
    fireEvent.keyDown(dialog.getByLabelText("Field type"), { key: "ArrowDown" });
    expect(view.getAllByRole("option").map((item) => item.textContent)).toEqual([
      "Relation",
      "Multiple relations",
      "People",
      "Lookup",
    ]);
    fireEvent.click(view.getByRole("option", { name: "Multiple relations" }));
    fireEvent.keyDown(dialog.getByLabelText("Related record type"), { key: "ArrowDown" });
    expect(view.queryByRole("option", { name: "Tasks" })).toBeNull();
    fireEvent.click(view.getByRole("option", { name: "Contacts" }));
    load.mockResolvedValueOnce({
      ...company,
      schemaVersion: 4,
      fields: [{ ...field, label: "Advisors" }],
    });
    const submit = dialog.getByRole("button", { name: "Create field" });
    expect(submit.matches(":disabled")).toBe(false);
    await act(async () => fireEvent.submit(submit.closest("form")!));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const request = createRelationFieldInput.extend({ organizationId });
    expect(request.parse(create.mock.calls[0]![0].data)).toEqual({
      organizationId: "org",
      objectKey: "company",
      expectedSchemaVersion: 3,
      field: {
        id: expect.any(String),
        name: "Advisors",
        type: "record",
        targetObjectKey: "contact",
        multiple: true,
      },
    });
    expect(await view.findByRole("button", { name: "Remove Advisors" })).toBeTruthy();
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a new field keeps its opening schema until cancellation and starts fresh when reopened", async () => {
  const data = { objectKey: "company" as const, schemaVersion: 3, fields: [] };
  load.mockResolvedValueOnce(data);
  const { client, view } = mount({ objectKey: data.objectKey });
  try {
    fireEvent.click(await view.findByRole("button", { name: "New field" }));
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Old draft" } });
    load.mockResolvedValueOnce({ ...data, schemaVersion: 4 });
    await act(async () => {
      await client.invalidateQueries();
    });
    const dialog = within(view.getByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("alert").textContent).toContain("Fields changed"));
    fireEvent.change(dialog.getByLabelText("Field name"), { target: { value: "Edited draft" } });
    fireEvent.submit(dialog.getByRole("button", { name: "Create field" }).closest("form")!);
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(view.queryByRole("dialog")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "New field" }));
    const reopened = within(view.getByRole("dialog"));
    expect(reopened.getByLabelText("Field name")).toHaveProperty("value", "");
    expect(reopened.queryByRole("alert")).toBeNull();
    fireEvent.change(reopened.getByLabelText("Field name"), { target: { value: "New draft" } });
    load.mockResolvedValueOnce({ ...data, schemaVersion: 5 });
    await act(async () =>
      fireEvent.submit(reopened.getByRole("button", { name: "Create field" }).closest("form")!),
    );
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0].data).toMatchObject({
      expectedSchemaVersion: 4,
      field: { name: "New draft" },
    });
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
  } finally {
    view.unmount();
    client.clear();
  }
});

test("workspace lookups drop unavailable choices and block submission when the source changes", async () => {
  const source = { ...field, id: crypto.randomUUID(), label: "Client" };
  const retired = { ...source, id: crypto.randomUUID(), label: "Former client", retired: true };
  const data = {
    objectKey: "contact" as const,
    schemaVersion: 5,
    fields: [source, retired, field],
    lookupTargets: [source, retired].map(({ id }) => ({
      referenceFieldId: id,
      fields: [{ id: "website", label: "Website" }],
    })),
  };
  load.mockResolvedValueOnce(data);
  const { client, view } = mount({ objectKey: data.objectKey });
  try {
    fireEvent.click(await view.findByRole("button", { name: "New field" }));
    const dialog = within(view.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Field name"), { target: { value: "Client site" } });
    fireEvent.keyDown(dialog.getByLabelText("Field type"), { key: "ArrowDown" });
    fireEvent.click(view.getByRole("option", { name: "Lookup" }));
    fireEvent.keyDown(dialog.getByLabelText("Relation field"), { key: "ArrowDown" });
    expect(view.getAllByRole("option").map((item) => item.textContent)).toEqual(["Client"]);
    fireEvent.click(view.getByRole("option", { name: "Client" }));
    const submit = dialog.getByRole("button", { name: "Create field" });
    expect(submit.matches(":disabled")).toBe(false);
    load.mockResolvedValueOnce({ ...data, schemaVersion: 6, lookupTargets: [] });
    await act(async () => {
      await client.invalidateQueries();
    });
    await waitFor(() => expect(submit.matches(":disabled")).toBe(true));
    expect(dialog.queryByText("Website")).toBeNull();
    fireEvent.submit(submit.closest("form")!);
    expect(create).not.toHaveBeenCalled();
  } finally {
    view.unmount();
    client.clear();
  }
});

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
    expect(view.queryByText("New field")).toBeNull();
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
