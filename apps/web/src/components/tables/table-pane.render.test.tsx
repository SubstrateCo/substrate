import "@/components/test-support";
import type { TableColumn, TablesWrite } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { TableDetail } from "./types";
import type { ActionPrompt } from "@/lib/agents/action-prompt";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");
// These tests cover the manual fallback when an agent prompt cannot be opened.
await mock.module("@/components/agents/prompts/use-agent-action", () => ({
  useAgentAction: () => (_prompt: ActionPrompt, fallback: () => void) => fallback(),
}));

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
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => children,
}));
await mock.module("./grid/table-grid", () => ({
  TableGrid: ({
    pagination,
  }: {
    pagination: { sorting: { onChange: (value: { id: string; desc: boolean }[]) => void } };
  }) => (
    <Button onClick={() => pagination.sorting.onChange([{ id: column.id, desc: true }])}>
      Sort rows
    </Button>
  ),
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
await mock.module("@/api/tables/requests", () => ({
  ...requests,
  queryTableRows: async () => ({ rows: [], nextCursor: null, schemaVersion: 1 }),
  getTablePeople: async () => {
    peopleReads++;
    return [];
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
function detail(version: number, rowCount: number): TableDetail {
  return {
    actors: [],
    table: {
      entityId: "00000000-0000-4000-8000-000000000003",
      organizationId: "org",
      entityType: "table",
      name: "Tracker",
      schemaVersion: version,
      rowCount,
      columns: [column],
      primaryColumnId: column.id,
      members: [],
      level: "owner",
      views: [
        { id: viewId, name: "Saved", filters: [], sort: null, visibleColumnIds: [column.id] },
      ],
    },
  };
}
function mount(rowCount = 0) {
  writes.length = 0;
  fail = false;
  peopleReads = 0;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const tree = (version: number) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TablePane
          organizationId="org"
          detail={detail(version, rowCount)}
          viewId={viewId}
          pageSize={10}
          onOpenRow={() => {}}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(tree(1));
  return {
    ui,
    refresh: (version: number) => ui.rerender(tree(version)),
    close: () => {
      ui.unmount();
      client.clear();
    },
  };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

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
