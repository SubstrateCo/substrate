import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { DataRow, TableActor } from "../types";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";
import { toast } from "sonner";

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

test("a failed checkbox save allows retry while another row is still saving", async () => {
  const rows = ["first", "second"].map((entityId) => ({
    entityId,
    tableEntityId: "table",
    title: entityId,
    version: 1,
    values: { done: false },
  }));
  const { ui, client, save } = mount({ id: "done", name: "Done", type: "checkbox" }, rows);
  const pending = Promise.withResolvers<void>();
  const error = spyOn(toast, "error").mockReturnValue(1);
  try {
    save
      .mockImplementationOnce(() => pending.promise)
      .mockImplementationOnce(() => {
        throw new Error("Private detail");
      });
    const [first, second] = ui.getAllByRole("checkbox", { name: "Done" });
    fireEvent.click(first!);
    fireEvent.click(second!);
    expect(error).toHaveBeenCalledWith("Your change couldn’t be saved. Try again.");
    expect(first!.hasAttribute("disabled")).toBe(true);
    fireEvent.click(second!);
    expect(save).toHaveBeenCalledTimes(3);
    await act(async () => pending.resolve());
    expect(first!.hasAttribute("disabled")).toBe(false);
  } finally {
    error.mockRestore();
    ui.unmount();
    client.clear();
  }
});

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
      fireEvent.submit(ui.getByRole("form", { name: "Edit Name" }));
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

test.each(["select", "multi_select", "actor", "record"] as const)(
  "%s cells distinguish literal Not set labels from absent and empty values",
  (type) => {
    const optionId = crypto.randomUUID();
    const chosenId = crypto.randomUUID();
    const base = { id: "value", name: "Value" };
    let column: TableColumn;
    if (type === "actor") column = { ...base, type, multiple: true };
    else if (type === "record") column = { ...base, type, types: ["project"], multiple: true };
    else
      column = {
        ...base,
        type,
        options: [
          { id: optionId, name: "Not set" },
          { id: chosenId, name: "Chosen" },
        ],
      };
    function value(entityId: string, title: string) {
      if (type === "select") return entityId;
      if (type === "record") return [{ entityId, entityType: "project" as const, title }];
      return [entityId];
    }
    const rows: DataRow[] = [
      { entityId: "absent", tableEntityId: "table", title: "Absent", version: 1, values: {} },
      {
        entityId: "literal",
        tableEntityId: "table",
        title: "Literal",
        version: 1,
        values: { value: value(optionId, "Not set") },
      },
      {
        entityId: "chosen",
        tableEntityId: "table",
        title: "Chosen",
        version: 1,
        values: { value: value(chosenId, "Chosen") },
      },
    ];
    if (type !== "select")
      rows.push({
        entityId: "empty",
        tableEntityId: "table",
        title: "Empty",
        version: 1,
        values: { value: [] },
      });
    const { ui, client } = mount(column, rows, [
      {
        entityId: optionId,
        name: "Not set",
        email: "not-set@example.test",
        image: null,
        type: "human",
      },
      {
        entityId: chosenId,
        name: "Chosen",
        email: "chosen@example.test",
        image: null,
        type: "human",
      },
    ]);
    try {
      const cells = ui.getAllByRole("button", { name: "Edit Value: Not set" });
      expect(cells.map((cell) => cell.textContent.trim())).toEqual(
        type === "select" ? ["", "Not set"] : ["", "Not set", ""],
      );
      expect(ui.getByRole("button", { name: "Edit Value: Chosen" }).textContent).toBe("Chosen");
    } finally {
      ui.unmount();
      client.clear();
    }
  },
);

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
  const setOptions = spyOn(MutationObserver.prototype, "setOptions");
  const { ui, client } = mount(column, rows);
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

test("inline grid Tab saves then focuses the next cell and Escape returns to the original cell", async () => {
  const column: TableColumn = {
    id: "name",
    name: "Name",
    type: "text",
    multiline: false,
  };
  const rows: DataRow[] = ["First", "Second"].map((title, index) => ({
    entityId: `row-${index}`,
    tableEntityId: "table",
    title,
    version: 1,
    values: { name: title },
  }));
  const { ui, client, save } = mount(column, rows);
  try {
    fireEvent.click(ui.getByRole("button", { name: "Edit Name: First" }));
    const input = ui.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "Updated" } });
    fireEvent.keyDown(input, { key: "Tab" });
    await waitFor(() => {
      expect(document.activeElement).toBe(ui.getByRole("button", { name: "Edit Name: Second" }));
    });
    expect(save).toHaveBeenCalledWith({
      rowId: "row-0",
      expectedVersion: 1,
      expectedSchemaVersion: 3,
      columnId: "name",
      value: "Updated",
    });
    fireEvent.click(ui.getByRole("button", { name: "Edit Name: Second" }));
    fireEvent.keyDown(ui.getByRole("textbox", { name: "Name" }), { key: "Escape" });
    await waitFor(() => {
      expect(document.activeElement).toBe(ui.getByRole("button", { name: "Edit Name: Second" }));
    });
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    ui.unmount();
    client.clear();
  }
});

test("lookup cells show their server display string without exposing a write control", () => {
  const column: TableColumn = {
    id: "lookup",
    name: "Related name",
    type: "lookup",
    referenceFieldId: "related",
    targetFieldId: "name",
  };
  const { ui, client } = mount(column, [
    {
      entityId: "row",
      tableEntityId: "table",
      title: "Row",
      version: 1,
      values: { lookup: "Resolved title" },
    },
  ]);
  try {
    expect(ui.getByRole("cell", { name: "Resolved title" }).textContent).toBe("Resolved title");
    expect(ui.queryByRole("button", { name: /Edit Related name/ })).toBeNull();
  } finally {
    ui.unmount();
    client.clear();
  }
});
