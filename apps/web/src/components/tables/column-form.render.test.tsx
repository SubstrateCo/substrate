import "@/components/test-support";
import type { FieldAvailability } from "@substrate/contracts/objects/availability";
import { recordTypes } from "@substrate/contracts/records";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { ComponentProps, ReactNode } from "react";

import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");

await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({
    children,
    onSubmit,
    error,
    disabled,
  }: {
    children: ReactNode;
    onSubmit: () => void;
    error: Error | null;
    disabled?: boolean;
  }) => (
    <form
      aria-label="Column"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {error && <p role="alert">Save failed</p>}
      <Button type="submit" disabled={disabled}>
        Save column
      </Button>
    </form>
  ),
}));
// Exercise field selection without coupling the form tests to Radix portal behaviour.
await mock.module("@/components/forms/select-field", () => ({
  SelectField: ({
    label,
    options,
    onChange,
    disabled,
    errors,
  }: {
    label: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
    disabled?: boolean;
    errors?: { message?: string }[];
  }) => (
    <div role="group" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {label}: {option.label}
        </Button>
      ))}
      {errors?.map((error, index) => (
        <p role="alert" key={index}>
          {error.message}
        </p>
      ))}
    </div>
  ),
}));
const { AppsContext } = await import("@/components/workspace/apps/organization-apps-context");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
let tableFields: TableColumn[] = [];
let rejectTableRead = false;
const tableReads: string[] = [];
const tableRequests = await import("@/api/tables/requests");
await mock.module("@/api/tables/requests", () => ({
  ...tableRequests,
  getTable: async ({ data }: { data: { tableId: string } }) => {
    tableReads.push(data.tableId);
    if (rejectTableRead) throw new Error("Unavailable");
    return { table: { columns: tableFields } };
  },
}));
let nativeFields: Partial<
  Record<FieldAvailability["objectKey"], NonNullable<FieldAvailability["lookupFields"]>>
> = {};
const objects = await import("@/api/objects");
await mock.module("@/api/objects", () => ({
  ...objects,
  loadFieldAvailability: async ({
    data,
  }: {
    data: { objectKey: FieldAvailability["objectKey"] };
  }) => ({
    objectKey: data.objectKey,
    schemaVersion: 1,
    fields: [],
    lookupFields: nativeFields[data.objectKey] ?? [{ id: "name", label: "Name" }],
  }),
}));
const { ColumnForm } = await import("./column-form");

function mount(props: Partial<ComponentProps<typeof ColumnForm>> = {}, enabled = true) {
  const saved: TableColumn[] = [];
  const closed = mock(() => {});
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const defaults = {
    pending: false,
    error: null,
    onClose: closed,
    onSave: async (value: TableColumn) => {
      saved.push(value);
    },
    ...props,
  };
  const tree = (error: Error | null = null) => (
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={{ organizationId: "org", userId: "user" }}>
        <AppsContext
          value={{
            ready: true,
            error: null,
            retry: () => {},
            enabled: () => enabled,
            entityEnabled: () => enabled,
          }}
        >
          <ColumnForm {...defaults} error={error} />
        </AppsContext>
      </WorkspaceScopeContext>
    </QueryClientProvider>
  );
  const ui = render(tree());
  return {
    ui,
    saved,
    closed,
    refreshError: () => ui.rerender(tree(new Error("Save failed"))),
    submit: async () => {
      await act(async () => fireEvent.submit(ui.getByRole("form", { name: "Column" })));
    },
  };
}

test("editing retains a disabled app's saved type and a failed draft", async () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["project"],
    multiple: true,
  };
  const attempts: TableColumn[] = [];
  const f = mount(
    {
      column,
      onSave: async (value) => {
        attempts.push(value);
        throw new Error("Save failed");
      },
    },
    false,
  );
  try {
    expect(f.ui.getByRole("checkbox", { name: "Projects" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(f.ui.queryByRole("checkbox", { name: "Tasks" })).toBeNull();
    fireEvent.change(f.ui.getByLabelText("Column name"), { target: { value: "Keep this draft" } });
    await f.submit();
    f.refreshError();
    expect(attempts).toEqual([expect.objectContaining({ ...column, name: "Keep this draft" })]);
    expect(f.closed).not.toHaveBeenCalled();
    const retained = f.ui.getByLabelText("Column name");
    if (!(retained instanceof HTMLInputElement)) throw new Error("Expected a column name input.");
    expect(retained.value).toBe("Keep this draft");
    expect(f.ui.getByRole("alert").textContent).toBe("Save failed");
  } finally {
    f.ui.unmount();
  }
});

test.each([false, true])("people columns preserve multiple=%s and retirement", async (multiple) => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "People",
    type: "actor",
    multiple,
    retired: true,
  };
  const f = mount({ column });
  try {
    await f.submit();
    expect(f.saved).toEqual([column]);
    expect(f.closed).toHaveBeenCalledTimes(1);
  } finally {
    f.ui.unmount();
  }
});

test("editing a record column preserves its description and inverse relationship name", async () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Projects",
    type: "record",
    types: ["project"],
    multiple: true,
    description: "Projects reviewed by this row.",
    inverseName: "Review rows",
  };
  const f = mount({ column });
  try {
    fireEvent.change(f.ui.getByLabelText("Column name"), {
      target: { value: "Reviewed projects" },
    });
    await f.submit();
    expect(f.saved).toEqual([{ ...column, name: "Reviewed projects" }]);
  } finally {
    f.ui.unmount();
  }
});

test("clearing a people column description preserves retirement without adding empty metadata", async () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "People",
    type: "actor",
    multiple: true,
    retired: true,
  };
  const f = mount({ column: { ...column, description: "People assigned to this row." } });
  try {
    fireEvent.change(f.ui.getByLabelText("Description"), { target: { value: "" } });
    await f.submit();
    expect(f.saved).toEqual([column]);
  } finally {
    f.ui.unmount();
  }
});

test("custom row links require a target table and cannot mix native record types", async () => {
  const tableId = crypto.randomUUID();
  const f = mount({
    tables: [
      {
        entityId: tableId,
        name: "Customers",
        description: "",
        aliases: [],
        terms: [],
        rules: [],
        actions: [],
        views: [],
        rowCount: 0,
        schemaVersion: 1,
        archived: false,
      },
    ],
  });
  try {
    fireEvent.change(f.ui.getByLabelText("Column name"), { target: { value: "Customer" } });
    fireEvent.click(f.ui.getByRole("button", { name: "Type: Records" }));
    fireEvent.click(f.ui.getByRole("checkbox", { name: "Projects" }));
    fireEvent.click(f.ui.getByRole("checkbox", { name: recordTypes.table_row.plural }));
    expect(f.ui.getByRole("checkbox", { name: "Projects" }).getAttribute("aria-checked")).toBe(
      "false",
    );
    await f.submit();
    expect(f.saved).toHaveLength(0);
    expect(f.closed).not.toHaveBeenCalled();
    fireEvent.click(f.ui.getByRole("button", { name: "Target table: Customers" }));
    fireEvent.click(f.ui.getByRole("checkbox", { name: "Allow multiple records" }));
    await f.submit();
    await waitFor(() => expect(f.saved).toHaveLength(1));
    expect(f.saved[0]).toMatchObject({
      type: "record",
      types: ["table_row"],
      targetTableId: tableId,
      multiple: true,
    });
  } finally {
    f.ui.unmount();
  }
});

test("lookup source changes clear the old target and exclude retired relations", async () => {
  const source: TableColumn = {
    id: crypto.randomUUID(),
    name: "Project",
    type: "record",
    types: ["project"],
    multiple: false,
  };
  const next = { ...source, id: crypto.randomUUID(), name: "Other project", multiple: true };
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Project name",
    type: "lookup",
    referenceFieldId: source.id,
    targetFieldId: "name",
  };
  const f = mount({
    column,
    columns: [source, next, { ...source, id: crypto.randomUUID(), name: "Retired", retired: true }],
  });
  try {
    expect(f.ui.queryByRole("button", { name: "Relation field: Retired" })).toBeNull();
    fireEvent.click(f.ui.getByRole("button", { name: "Relation field: Other project" }));
    await f.submit();
    expect(f.saved).toHaveLength(0);
    fireEvent.click(await f.ui.findByRole("button", { name: "Field to show: Name" }));
    await f.submit();
    expect(f.saved).toEqual([expect.objectContaining({ ...column, referenceFieldId: next.id })]);
  } finally {
    f.ui.unmount();
  }
});

test("custom lookup choices use readable scalar labels and block saving after a failed target change", async () => {
  const tableId = crypto.randomUUID();
  const otherTableId = crypto.randomUUID();
  const nameId = crypto.randomUUID();
  tableReads.length = 0;
  rejectTableRead = false;
  tableFields = [
    { id: nameId, name: "Customer name", type: "text", multiline: false },
    {
      id: crypto.randomUUID(),
      name: "Old field",
      type: "number",
      format: "number",
      decimals: 2,
      retired: true,
    },
    { id: crypto.randomUUID(), name: "Owner", type: "actor", multiple: false },
    {
      id: crypto.randomUUID(),
      name: "Nested lookup",
      type: "lookup",
      referenceFieldId: crypto.randomUUID(),
      targetFieldId: "name",
    },
  ];
  const source: TableColumn = {
    id: crypto.randomUUID(),
    name: "Customer",
    type: "record",
    types: ["table_row"],
    targetTableId: tableId,
    multiple: false,
  };
  const next = {
    ...source,
    id: crypto.randomUUID(),
    name: "Private customer",
    targetTableId: otherTableId,
  };
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Customer name",
    type: "lookup",
    referenceFieldId: source.id,
    targetFieldId: nameId,
  };
  const f = mount({ column, columns: [source, next] });
  try {
    await f.ui.findByRole("button", { name: "Field to show: Customer name" });
    expect(f.ui.queryByRole("button", { name: "Field to show: Old field" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Field to show: Owner" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Field to show: Nested lookup" })).toBeNull();
    rejectTableRead = true;
    fireEvent.click(f.ui.getByRole("button", { name: "Relation field: Private customer" }));
    await f.ui.findByText("Couldn’t load linked fields.");
    expect(f.ui.queryByRole("button", { name: "Field to show: Customer name" })).toBeNull();
    await f.submit();
    expect(f.saved).toHaveLength(0);
    expect(tableReads).toEqual([tableId, otherTableId]);
  } finally {
    rejectTableRead = false;
    f.ui.unmount();
  }
});

test("mixed native relations offer only fields readable on every target type", async () => {
  nativeFields = {
    project: [
      { id: "name", label: "Name" },
      { id: "description", label: "Description" },
    ],
    company: [
      { id: "name", label: "Name" },
      { id: "website", label: "Website" },
    ],
  };
  const source: TableColumn = {
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["project", "company"],
    multiple: true,
  };
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Related name",
    type: "lookup",
    referenceFieldId: source.id,
    targetFieldId: "description",
  };
  const f = mount({ column, columns: [source] });
  try {
    await f.ui.findByRole("button", { name: "Field to show: Name" });
    expect(f.ui.queryByRole("button", { name: "Field to show: Description" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Field to show: Website" })).toBeNull();
    await f.submit();
    expect(f.saved).toHaveLength(0);
    fireEvent.click(f.ui.getByRole("button", { name: "Field to show: Name" }));
    await f.submit();
    expect(f.saved).toEqual([expect.objectContaining({ ...column, targetFieldId: "name" })]);
  } finally {
    nativeFields = {};
    f.ui.unmount();
  }
});
