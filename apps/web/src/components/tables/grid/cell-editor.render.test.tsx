import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { DataRow } from "../types";
import type { SaveCell } from "./cell-editor";
import { expect, mock, test } from "bun:test";

const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { CellEditor, InlineCellEditor } = await import("./cell-editor");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { act, fireEvent, render, waitFor } = await import("@testing-library/react");

const column: Extract<TableColumn, { type: "text" }> = {
  id: "name",
  name: "Name",
  type: "text",
  multiline: false,
};
const row: DataRow = {
  entityId: "row",
  tableEntityId: "table",
  title: "Original",
  version: 2,
  values: { name: "Original" },
};

function inputValue(element: HTMLElement) {
  if (!(element instanceof HTMLInputElement)) throw new Error("Expected an input.");
  return element.value;
}

function mount(onSave: SaveCell = async () => {}) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const onClose = mock((_direction?: number) => {});
  const tree = (current: DataRow) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <InlineCellEditor
          column={column}
          row={current}
          actors={[]}
          schemaVersion={3}
          onSave={onSave}
          onClose={onClose}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
  const ui = render(tree(row));
  return {
    ui,
    onClose,
    refresh: (current: DataRow) => ui.rerender(tree(current)),
    close: () => {
      ui.unmount();
      client.clear();
    },
  };
}

test("multi-select reads the selection once and keeps its order when removing a choice", () => {
  const options = Array.from({ length: 40 }, (_, i) => ({ id: String(i), name: `Choice ${i}` }));
  const ids = ["29", "4", "18", "7", "33", "12"];
  let reads = 0;
  const value = new Proxy(ids, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  const onChange = mock(() => {});
  const ui = render(
    <CellEditor
      column={{ id: "choices", type: "multi_select", name: "Choices", options }}
      value={value}
      references={[]}
      actors={[]}
      onChange={onChange}
    />,
  );
  try {
    const checked = ui.getAllByRole("checkbox", { checked: true });
    expect(checked).toHaveLength(ids.length);
    expect(reads).toBeLessThanOrEqual(ids.length);
    fireEvent.click(ui.getByRole("checkbox", { name: "Choice 18" }));
    expect(onChange).toHaveBeenCalledWith(["29", "4", "7", "33", "12"]);
  } finally {
    ui.unmount();
  }
});

test("inline cell Tab retains a failed draft and retries with its original row versions", async () => {
  let fail = true;
  const save = mock(async () => {
    if (fail) throw new Error("Could not save");
  });
  const f = mount(save);
  try {
    const input = f.ui.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "My draft" } });
    fireEvent.keyDown(input, { key: "Tab" });
    await waitFor(() => expect(f.ui.getByRole("alert").textContent).toBe("Could not save"));
    expect(f.onClose).not.toHaveBeenCalled();
    expect(inputValue(input)).toBe("My draft");
    fail = false;
    fireEvent.keyDown(input, { key: "Tab", shiftKey: true });
    await waitFor(() => expect(f.onClose).toHaveBeenCalledWith(-1));
    expect(save.mock.calls).toHaveLength(2);
    expect(save).toHaveBeenLastCalledWith({
      rowId: "row",
      expectedVersion: 2,
      expectedSchemaVersion: 3,
      columnId: "name",
      value: "My draft",
    });
  } finally {
    f.close();
  }
});

test("inline cell refresh keeps the draft and blocks a stale write until explicit reload", async () => {
  const save = mock(async () => {});
  const f = mount(save);
  try {
    fireEvent.change(f.ui.getByRole("textbox", { name: "Name" }), {
      target: { value: "My draft" },
    });
    f.refresh({ ...row, version: 4, values: { name: "New server value" } });
    const input = f.ui.getByRole("textbox", { name: "Name" });
    expect(inputValue(input)).toBe("My draft");
    fireEvent.keyDown(input, { key: "Tab" });
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(f.ui.getByRole("button", { name: "Discard draft and load latest" }));
    expect(inputValue(input)).toBe("New server value");
    await act(async () => {
      fireEvent.submit(f.ui.getByRole("form", { name: "Edit Name" }));
    });
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        rowId: "row",
        expectedVersion: 4,
        expectedSchemaVersion: 3,
        columnId: "name",
        value: "New server value",
      }),
    );
  } finally {
    f.close();
  }
});

test("inline cell Escape cancels without writing the draft", () => {
  const save = mock(async () => {});
  const f = mount(save);
  try {
    const input = f.ui.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "Discard this" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(f.onClose).toHaveBeenCalledWith();
    expect(save).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test("ordinary Save after a failed Tab does not move to another cell", async () => {
  let fail = true;
  const f = mount(async () => {
    if (fail) throw new Error("Could not save");
  });
  try {
    const input = f.ui.getByRole("textbox", { name: "Name" });
    fireEvent.change(input, { target: { value: "My draft" } });
    fireEvent.keyDown(input, { key: "Tab" });
    await waitFor(() => expect(f.ui.getByRole("alert").textContent).toBe("Could not save"));
    fail = false;
    fireEvent.submit(f.ui.getByRole("form", { name: "Edit Name" }));
    await waitFor(() => expect(f.onClose).toHaveBeenCalledWith(undefined));
  } finally {
    f.close();
  }
});
