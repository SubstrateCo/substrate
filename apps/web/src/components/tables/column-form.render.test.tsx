import "@/components/test-support";
import type { TableColumn } from "@substrate/contracts/tables/input";

import type { ReactNode } from "react";

import { expect, mock, test } from "bun:test";

const { act, fireEvent, render } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");

await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({
    children,
    onSubmit,
    error,
  }: {
    children: ReactNode;
    onSubmit: () => void;
    error: Error | null;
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
      <Button type="submit">Save column</Button>
    </form>
  ),
}));
const { AppsContext } = await import("@/components/workspace/apps/organization-apps-context");
const { ColumnForm } = await import("./column-form");

test("editing retains a disabled app's saved type, excludes new disabled types, and preserves a failed draft", async () => {
  const column: TableColumn = {
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types: ["project"],
    multiple: true,
  };
  const saved: TableColumn[] = [];
  const closed = mock(() => {});
  let error: Error | null = null;
  const tree = () => (
    <AppsContext
      value={{
        ready: true,
        error: null,
        retry: () => {},
        enabled: () => false,
        entityEnabled: () => false,
      }}
    >
      <ColumnForm
        column={column}
        pending={false}
        error={error}
        onClose={closed}
        onSave={async (value) => {
          saved.push(value);
          throw new Error("Save failed");
        }}
      />
    </AppsContext>
  );
  const ui = render(tree());
  try {
    expect(ui.getByRole("checkbox", { name: "Projects" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(ui.queryByRole("checkbox", { name: "Tasks" })).toBeNull();
    await act(async () => {
      fireEvent.change(ui.getByLabelText("Column name"), { target: { value: "Keep this draft" } });
    });
    const draft = ui.getByLabelText("Column name");
    if (!(draft instanceof HTMLInputElement)) throw new Error("Expected the column name input");
    expect(draft.value).toBe("Keep this draft");
    await act(async () => {
      fireEvent.submit(ui.getByRole("form", { name: "Column" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    error = new Error("Save failed");
    ui.rerender(tree());
    expect(saved).toEqual([{ ...column, name: "Keep this draft" }]);
    expect(closed).not.toHaveBeenCalled();
    const retained = ui.getByLabelText("Column name");
    if (!(retained instanceof HTMLInputElement)) throw new Error("Expected the column name input");
    expect(retained.value).toBe("Keep this draft");
    expect(ui.getByRole("alert").textContent).toBe("Save failed");
  } finally {
    ui.unmount();
  }
});
