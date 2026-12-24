import "@/components/test-support";
import { fireEvent, render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { FieldManagement } = await import("./field-management");

const fields = [
  { id: "custom", label: "Title", kind: "extension" as const, retired: false },
  { id: "old", label: "Estimate", kind: "extension" as const, retired: true },
];
const props = {
  fields,
  scope: { objectKey: "task" as const, projectEntityId: "project" },
  scopeName: "Launch",
  schemaVersion: 4,
  pending: false,
  error: null,
  onReset: mock(),
};

test("a custom field named Title uses its own ID and cancellation sends nothing", () => {
  const change = mock();
  const view = render(<FieldManagement {...props} onChange={change} />);
  try {
    fireEvent.click(view.getByRole("button", { name: "Remove Title" }));
    const dialog = within(view.getByRole("dialog"));
    expect(dialog.getByText(/Launch/)).toBeTruthy();
    expect(dialog.getByText(/Existing values are kept/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Remove Title" }));
    fireEvent.click(view.getByRole("button", { name: "Remove field" }));
    expect(change.mock.calls[0]?.[0]).toEqual({
      objectKey: "task",
      projectEntityId: "project",
      fieldId: "custom",
      action: "retire",
      expectedSchemaVersion: 4,
    });
  } finally {
    view.unmount();
  }
});

test("a refreshed schema cannot silently retarget an open restore confirmation", () => {
  const change = mock();
  const view = render(<FieldManagement {...props} onChange={change} />);
  try {
    fireEvent.click(view.getByRole("button", { name: "Restore Estimate" }));
    view.rerender(<FieldManagement {...props} schemaVersion={5} onChange={change} />);
    const dialog = within(view.getByRole("dialog"));
    expect(dialog.getByRole("alert").textContent).toContain("changed");
    fireEvent.click(dialog.getByRole("button", { name: "Restore field" }));
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    fireEvent.click(view.getByRole("button", { name: "Restore Estimate" }));
    fireEvent.click(view.getByRole("button", { name: "Restore field" }));
    expect(change.mock.calls[0]?.[0]).toEqual({
      objectKey: "task",
      projectEntityId: "project",
      fieldId: "old",
      action: "restore",
      expectedSchemaVersion: 5,
    });
  } finally {
    view.unmount();
  }
});
