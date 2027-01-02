import "@/components/test-support";
import type { TableColumn, TableView, TablesWrite } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { TableDetail } from "./types";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor, within } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");

await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({
    title,
    saveLabel,
    onSubmit,
    children,
    error,
    pending,
  }: {
    title: string;
    saveLabel: string;
    onSubmit: () => void;
    children: ReactNode;
    error?: Error | null;
    pending?: boolean;
  }) => (
    <form
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {error && <p role="alert">Schema conflict</p>}
      <Button type="submit" disabled={pending}>
        {saveLabel}
      </Button>
    </form>
  ),
}));
const dropdown = await import("@/components/ui/dropdown-menu");
await mock.module("@/components/ui/dropdown-menu", () => ({
  ...dropdown,
  DropdownMenu: ({ children }: { children: ReactNode }) => children,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => (
    <Button onClick={onSelect}>{children}</Button>
  ),
  DropdownMenuSeparator: () => null,
  DropdownMenuRadioGroup: ({ children }: { children: ReactNode }) => children,
  DropdownMenuRadioItem: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
}));
let gridEditable = false;
let gridEditMode = false;
let gridColumns: string[] = [];
let gridWidths: Readonly<Record<string, string | undefined>> = {};
await mock.module("./grid/table-grid", () => ({
  TableGrid: ({
    pagination,
    editable,
    editMode,
    onEditingChange,
    columns,
    widths,
  }: {
    pagination: {
      pageIndex: number;
      hasNextPage: boolean;
      onPageChange: (index: number) => void;
      sorting: { onChange: (value: { id: string; desc: boolean }[]) => void };
    };
    editable: boolean;
    editMode: boolean;
    onEditingChange: (active: boolean) => void;
    columns: TableColumn[];
    widths: typeof gridWidths;
  }) => {
    gridEditable = editable;
    gridEditMode = editMode;
    gridColumns = columns.map((item) => item.id);
    gridWidths = widths;
    return (
      <>
        <Button onClick={() => onEditingChange(true)}>Start cell edit</Button>
        <Button onClick={() => onEditingChange(false)}>Finish cell edit</Button>
        <Button onClick={() => pagination.sorting.onChange([{ id: column.id, desc: true }])}>
          Sort rows
        </Button>
        {pagination.hasNextPage && (
          <Button onClick={() => pagination.onPageChange(pagination.pageIndex + 1)}>
            Next page
          </Button>
        )}
        <span>Page {pagination.pageIndex + 1}</span>
      </>
    );
  },
}));
await mock.module("@/components/records/management/share-access-sheet", () => ({
  ShareAccessSheet: ({ onClose }: { onClose: () => void }) => (
    <Button onClick={onClose}>Close sharing</Button>
  ),
}));
const requests = await import("@/api/tables/requests");
const writes: TablesWrite[] = [];
let fail = false;
let peopleReads = 0;
const archiveWrites: { organizationId: string; tableId: string; archived: boolean }[] = [];
await mock.module("@/api/tables/requests", () => ({
  ...requests,
  getTable: async () => detail(1, 0),
  queryTableRows: async () => ({ rows: [], nextCursor: "next", schemaVersion: 1 }),
  getTablePeople: async () => {
    peopleReads++;
    return [];
  },
  archiveTable: async ({ data }: { data: (typeof archiveWrites)[number] }) => {
    archiveWrites.push(data);
  },
  mutateTables: async ({ data }: { data: TablesWrite }) => {
    writes.push(data);
    if (fail) throw new Error("Schema conflict");
    return { schemaVersion: 8 };
  },
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TablePane } = await import("./table-pane");
const column: TableColumn = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "text",
  name: "Name",
  multiline: false,
};
const viewId = "00000000-0000-4000-8000-000000000002";
type PaneOptions = {
  level?: TableDetail["table"]["level"];
  archived?: boolean;
  columns?: TableColumn[];
};
function detail(version: number, rowCount: number, options: PaneOptions = {}): TableDetail {
  return {
    actors: [],
    table: {
      entityId: "00000000-0000-4000-8000-000000000003",
      organizationId: "org",
      entityType: "table",
      archived: options.archived ?? false,
      name: "Tracker",
      description: "",
      aliases: [],
      terms: [],
      rules: [],
      actions: [],
      schemaVersion: version,
      rowCount,
      columns: options.columns ?? [column],
      primaryColumnId: column.id,
      members: [],
      level: options.level ?? "owner",
      views: [
        {
          id: viewId,
          name: "Saved",
          filters: [],
          sort: null,
          visibleColumnIds: (options.columns ?? [column]).map((item) => item.id),
        },
      ],
    },
  };
}
function mount(rowCount = 0, options: PaneOptions = {}) {
  writes.length = 0;
  fail = false;
  peopleReads = 0;
  archiveWrites.length = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const tree = (version: number, change: Partial<TableDetail["table"]> = {}) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablePane
          organizationId="org"
          detail={{
            ...detail(version, rowCount, options),
            table: { ...detail(version, rowCount, options).table, ...change },
          }}
          viewId={viewId}
          pageSize={10}
          onOpenRow={() => {}}
          onDeleted={() => {}}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(tree(1));
  return {
    ui,
    refresh: (version: number, change?: Partial<TableDetail["table"]>) =>
      ui.rerender(tree(version, change)),
    close: () => {
      ui.unmount();
      client.clear();
    },
  };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("table interaction mode defaults to browse and cannot leave an active edit", () => {
  const f = mount();
  try {
    expect(gridEditMode).toBe(false);
    fireEvent.click(f.ui.getByRole("radio", { name: "Edit" }));
    expect(gridEditMode).toBe(true);
    fireEvent.click(f.ui.getByRole("button", { name: "Start cell edit" }));
    const browse = f.ui.getByRole("radio", { name: "Browse" });
    expect(browse.hasAttribute("disabled")).toBe(true);
    fireEvent.click(browse);
    expect(gridEditMode).toBe(true);
    fireEvent.click(f.ui.getByRole("button", { name: "Finish cell edit" }));
    fireEvent.click(browse);
    expect(gridEditMode).toBe(false);
    expect(writes).toHaveLength(0);
  } finally {
    f.close();
  }
});

test("read-only tables do not offer an interaction mode that enables editing", () => {
  const f = mount(0, { level: "view" });
  try {
    expect(gridEditable).toBe(false);
    expect(gridEditMode).toBe(false);
    expect(f.ui.queryByRole("radiogroup", { name: "Table interaction mode" })).toBeNull();
  } finally {
    f.close();
  }
});

test("renaming an open view preserves settings refreshed after the dialog opened", async () => {
  const f = mount();
  try {
    fireEvent.click(f.ui.getByRole("button", { name: "Rename view" }));
    fireEvent.change(f.ui.getByLabelText("View name"), { target: { value: "Renamed" } });
    const remote: TableView = {
      ...detail(7, 0).table.views[0]!,
      sort: { fieldId: column.id, direction: "desc" },
      filters: [{ fieldId: column.id, operator: "eq", value: "Remote" }],
    };
    f.refresh(7, { views: [remote] });
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Rename view" }));
      await settle();
    });
    expect(writes[0]).toMatchObject({
      action: "updateTable",
      expectedSchemaVersion: 7,
      views: [{ ...remote, name: "Renamed" }],
    });
  } finally {
    f.close();
  }
});

test("new rows can be added after a table exceeds 10,000 rows", async () => {
  const f = mount(10_001);
  try {
    await act(async () => {
      fireEvent.click(f.ui.getByRole("button", { name: "New row" }));
      await settle();
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      action: "mutateRows",
      expectedSchemaVersion: 1,
      mutations: [{ action: "create" }],
    });
  } finally {
    f.close();
  }
});

test("sharing a table without actor columns loads people only while sharing is open", async () => {
  const f = mount();
  try {
    await act(settle);
    expect(peopleReads).toBe(0);
    fireEvent.click(f.ui.getByRole("button", { name: "Share" }));
    await act(settle);
    expect(peopleReads).toBe(1);
    fireEvent.click(f.ui.getByRole("button", { name: "Close sharing" }));
    await act(settle);
    expect(peopleReads).toBe(1);
  } finally {
    f.close();
  }
});

test("saving a view retains its original schema version and draft after a conflicting refresh", async () => {
  const f = mount();
  try {
    expect(f.ui.queryByRole("button", { name: "Save view changes" })).toBeNull();
    expect(f.ui.getByRole("button", { name: "Rename view" })).toBeDefined();
    fireEvent.click(f.ui.getByRole("button", { name: "Sort rows" }));
    fireEvent.click(f.ui.getByRole("button", { name: "Save view changes" }));
    fireEvent.change(f.ui.getByLabelText("View name"), { target: { value: "My unsaved view" } });
    f.refresh(7);
    fail = true;
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Save view" }));
      await settle();
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      action: "updateTable",
      expectedSchemaVersion: 1,
      views: [
        expect.objectContaining({
          name: "My unsaved view",
          sort: { fieldId: column.id, direction: "desc" },
        }),
      ],
    });
    const input = f.ui.getByLabelText("View name");
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected the view name input");
    expect(input.value).toBe("My unsaved view");
    expect(f.ui.getByRole("alert").textContent).toBe("Schema conflict");
  } finally {
    f.close();
  }
});

test("reset returns to the first page and loads the refreshed view's columns", async () => {
  const extra = { ...column, id: crypto.randomUUID(), name: "Extra" };
  const f = mount(0, { columns: [column, extra] });
  try {
    fireEvent.click(f.ui.getByRole("button", { name: "Sort rows" }));
    fireEvent.click(await f.ui.findByRole("button", { name: "Next page" }));
    f.refresh(7, { views: detail(7, 0).table.views });
    expect(gridColumns).toEqual([column.id, extra.id]);
    expect(f.ui.getByText("Page 2")).toBeDefined();
    fireEvent.click(f.ui.getByRole("button", { name: "Reset view" }));
    expect(f.ui.getByText("Page 1")).toBeDefined();
    expect(gridColumns).toEqual([column.id]);
    expect(f.ui.queryByRole("button", { name: "Reset view" })).toBeNull();
  } finally {
    f.close();
  }
});

test("the next view save uses the confirmed schema version even after a remote change", async () => {
  const f = mount();
  const save = async () => {
    fireEvent.click(f.ui.getByRole("button", { name: "Save view changes" }));
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Save view" }));
      await settle();
    });
  };
  try {
    fireEvent.click(f.ui.getByRole("button", { name: "Sort rows" }));
    await save();
    f.refresh(9);
    await save();
    expect(writes[1]).toMatchObject({ action: "updateTable", expectedSchemaVersion: 8 });
  } finally {
    f.close();
  }
});

test("renaming a view uses the refreshed schema version and keeps the name on failure", async () => {
  const f = mount();
  try {
    f.refresh(7);
    fireEvent.click(f.ui.getByRole("button", { name: "Rename view" }));
    fireEvent.change(f.ui.getByLabelText("View name"), { target: { value: "Renamed draft" } });
    fail = true;
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Rename view" }));
      await settle();
    });
    expect(writes[0]).toMatchObject({ action: "updateTable", expectedSchemaVersion: 7 });
    const input = f.ui.getByLabelText("View name");
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected the view name input");
    expect(input.value).toBe("Renamed draft");
    expect(f.ui.getByRole("alert").textContent).toBe("Schema conflict");
    fail = false;
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Rename view" }));
      await settle();
    });
    expect(writes).toHaveLength(2);
    expect(f.ui.queryByRole("form", { name: "Rename view" })).toBeNull();
  } finally {
    f.close();
  }
});

test("table editors can add rows but cannot open owner-only schema controls", () => {
  const f = mount(0, { level: "edit" });
  try {
    expect(f.ui.getByRole("button", { name: "New row" })).toBeDefined();
    expect(f.ui.queryByRole("button", { name: "Add column" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Archive table" })).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Rename view" })).toBeNull();
    fireEvent.click(f.ui.getByRole("button", { name: "Sort rows" }));
    expect(f.ui.queryByRole("button", { name: "Save view changes" })).toBeNull();
    fireEvent.click(f.ui.getByRole("button", { name: "Columns" }));
    expect(f.ui.queryByLabelText("Row title")).toBeNull();
    expect(f.ui.queryByRole("button", { name: "Edit Name" })).toBeNull();
  } finally {
    f.close();
  }
});

test("losing ownership dismisses a pending table deletion even if access returns", () => {
  const f = mount(0, { archived: true });
  try {
    fireEvent.click(f.ui.getByRole("button", { name: "Delete table" }));
    expect(f.ui.getByRole("dialog")).toBeDefined();
    f.refresh(2, { level: "edit", archived: true });
    expect(f.ui.queryByRole("dialog")).toBeNull();
    f.refresh(3, { level: "owner", archived: true });
    expect(f.ui.queryByRole("dialog")).toBeNull();
  } finally {
    f.close();
  }
});

test("a remote archive dismisses the confirmation instead of offering the opposite action", () => {
  const f = mount();
  try {
    expect(f.ui.queryByRole("button", { name: "Delete table" })).toBeNull();
    fireEvent.click(f.ui.getByRole("button", { name: "Archive table" }));
    expect(f.ui.getByRole("dialog")).toBeDefined();
    f.refresh(2, { archived: true });
    expect(f.ui.queryByRole("dialog")).toBeNull();
    expect(f.ui.getByRole("button", { name: "Restore table" })).toBeDefined();
    fireEvent.click(f.ui.getByRole("button", { name: "Delete table" }));
    expect(f.ui.getByRole("dialog")).toBeDefined();
    f.refresh(3, { archived: false });
    expect(f.ui.queryByRole("dialog")).toBeNull();
  } finally {
    f.close();
  }
});

test("table archiving and restoration wait for confirmation and use the existing archive flow", async () => {
  for (const archived of [false, true]) {
    const f = mount(0, { archived });
    const label = archived ? "Restore table" : "Archive table";
    try {
      if (archived) {
        expect(gridEditable).toBe(false);
        expect(f.ui.queryByRole("button", { name: "New row" })).toBeNull();
        expect(f.ui.queryByRole("button", { name: "Add column" })).toBeNull();
      }
      fireEvent.click(f.ui.getByRole("button", { name: label }));
      expect(archiveWrites).toHaveLength(0);
      const confirm = within(f.ui.getByRole("dialog"));
      fireEvent.click(confirm.getByRole("button", { name: label }));
      await waitFor(() =>
        expect(archiveWrites).toEqual([
          {
            organizationId: "org",
            tableId: detail(1, 0).table.entityId,
            archived: !archived,
          },
        ]),
      );
    } finally {
      f.close();
    }
  }
});

test("column controls resize locally and save the shown column order without losing hidden fields", async () => {
  const budget: TableColumn = {
    id: "00000000-0000-4000-8000-000000000004",
    name: "Budget",
    type: "number",
    format: "number",
    decimals: 2,
  };
  const f = mount(0, { columns: [column, budget] });
  try {
    fireEvent.click(f.ui.getByRole("button", { name: "Columns" }));
    fireEvent.click(f.ui.getByRole("button", { name: "Move Budget left" }));
    expect(gridColumns).toEqual([budget.id, column.id]);
    fireEvent.keyDown(f.ui.getByRole("combobox", { name: "Budget width" }), { key: "ArrowDown" });
    fireEvent.click(await f.ui.findByRole("option", { name: "Wide" }));
    expect(gridWidths[budget.id]).toBe("w-56");
    fireEvent.click(f.ui.getByRole("checkbox", { name: "Name" }));
    expect(gridColumns).toEqual([budget.id]);
    fireEvent.click(f.ui.getByRole("checkbox", { name: "Name" }));
    expect(gridColumns).toEqual([budget.id, column.id]);
    fireEvent.keyDown(f.ui.getByRole("checkbox", { name: "Name" }), { key: "Escape" });
    fireEvent.click(f.ui.getByRole("button", { name: "Save view changes" }));
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Save view" }));
      await settle();
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      action: "updateTable",
      views: [expect.objectContaining({ visibleColumnIds: [budget.id, column.id] })],
    });
  } finally {
    f.close();
  }
});
