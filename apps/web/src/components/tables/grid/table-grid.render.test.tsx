import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import type { DataRow } from "../types";
import { act, fireEvent, render } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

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
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { TableGrid } = await import("./table-grid");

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
  const save = mock(async () => {});
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <TableGrid
          columns={[column]}
          primaryColumnId={column.id}
          rows={rows}
          actors={[]}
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
            pageSize: 10,
            hasNextPage: false,
            onPageChange: () => {},
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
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
