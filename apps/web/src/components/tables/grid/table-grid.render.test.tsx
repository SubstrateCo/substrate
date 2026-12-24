import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { DataRow, TableActor } from "../types";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const { Button } = await import("@/components/ui/button");

await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({ children, onSubmit }: { children: ReactNode; onSubmit: () => void }) => (
    <form
      aria-label="Cell"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <Button type="submit">Save value</Button>
    </form>
  ),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));
const { MutationObserver, QueryClient, QueryClientProvider } =
  await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TableGrid } = await import("./table-grid");

function mount(column: TableColumn, rows: DataRow[], actors: TableActor[] = []) {
  const save = mock(async () => {});
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TableGrid
          columns={[column]}
          primaryColumnId={column.id}
          rows={rows}
          actors={actors}
          schemaVersion={3}
          editable
          onSave={save}
          onOpen={() => {}}
          onDelete={() => {}}
          loading={false}
          fetching={false}
          error={null}
          onRetry={() => {}}
          pagination={{
            mode: "server",
            pageIndex: 0,
            pageSize: 100,
            hasNextPage: false,
            onPageChange: () => {},
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { ui, client, save };
}

test("record cells show the first tag and count while naming all references", () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Projects",
    type: "record",
    types: ["project"],
    multiple: true,
  };
  const references = ["Launch", "Sales", "Design"].map((title) => ({
    entityId: crypto.randomUUID(),
    entityType: "project" as const,
    title,
  }));
  const { ui, client } = mount(column, [
    {
      entityId: "row",
      tableEntityId: "table",
      title: "Row",
      version: 1,
      values: { [column.id]: references },
    },
  ]);
  try {
    const cell = ui.getByRole("button", { name: "Edit Projects: Launch, Sales, Design" });
    expect(cell.textContent).toBe("Launch+2");
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("a page of assignees reads the workspace directory at most once", () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Owners",
    type: "actor",
    multiple: true,
  };
  let reads = 0;
  const actors: TableActor[] = Array.from({ length: 500 }, (_, i) => {
    const id = crypto.randomUUID();
    return {
      get entityId() {
        reads++;
        return id;
      },
      name: `Person ${i}`,
      email: `p${i}@example.test`,
      image: null,
      type: "human",
    };
  });
  const owners = [...actors.slice(-5).map((actor) => actor.entityId), crypto.randomUUID()];
  const rows = Array.from({ length: 100 }, (_, i) => ({
    entityId: `row-${i}`,
    tableEntityId: "table",
    title: "Row",
    version: 1,
    values: { [column.id]: owners },
  }));
  reads = 0;
  const { ui, client } = mount(column, rows, actors);
  try {
    expect(
      ui.getAllByText(
        "Person 495, Person 496, Person 497, Person 498, Person 499, Unavailable assignee",
      ),
    ).toHaveLength(rows.length);
    expect(reads).toBeLessThanOrEqual(actors.length);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("literal Not set text stays visible and saves as text instead of an empty cell", async () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Name",
    type: "text",
    multiline: false,
  };
  const rows: DataRow[] = ["", "Not set"].map((value, index) => ({
    entityId: `row-${index}`,
    tableEntityId: "table",
    title: "Row",
    version: 1,
    values: value ? { [column.id]: value } : {},
  }));
  const { ui, client, save } = mount(column, rows);
  try {
    const cells = ui.getAllByRole("button", { name: "Edit Name: Not set" });
    expect(cells.map((cell) => cell.textContent.trim())).toEqual(["", "Not set"]);
    fireEvent.click(cells[1]!);
    const input = ui.getByLabelText("Name");
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected the cell value input");
    expect(input.value).toBe("Not set");
    await act(async () => {
      fireEvent.submit(ui.getByRole("form", { name: "Cell" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(save).toHaveBeenCalledWith({
      rowId: "row-1",
      expectedVersion: 1,
      expectedSchemaVersion: 3,
      columnId: column.id,
      value: "Not set",
    });
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("table cells mount zero MutationObserver instances at rest regardless of grid size", () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Title",
    type: "text",
    multiline: false,
  };
  const rows: DataRow[] = Array.from({ length: 50 }, (_, index) => ({
    entityId: `row-${index}`,
    tableEntityId: "table",
    title: `Row ${index}`,
    version: 1,
    values: { [column.id]: `Value ${index}` },
  }));
  const client = new QueryClient();
  const setOptions = spyOn(MutationObserver.prototype, "setOptions");
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TableGrid
          columns={[column]}
          primaryColumnId={column.id}
          rows={rows}
          actors={[]}
          schemaVersion={1}
          editable
          onSave={async () => {}}
          onOpen={() => {}}
          onDelete={() => {}}
          loading={false}
          fetching={false}
          error={null}
          onRetry={() => {}}
          pagination={{
            mode: "server",
            pageIndex: 0,
            pageSize: 50,
            hasNextPage: false,
            onPageChange: () => {},
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  try {
    expect(setOptions).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole("button", { name: "Edit Title: Value 0" }));
    expect(setOptions.mock.calls.length).toBeGreaterThan(0);
    expect(setOptions.mock.calls.length).toBeLessThanOrEqual(2);
  } finally {
    setOptions.mockRestore();
    ui.unmount();
    client.clear();
  }
});
