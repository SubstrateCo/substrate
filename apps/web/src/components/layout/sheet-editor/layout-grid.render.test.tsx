import "@/components/test-support";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const { SheetLayoutGrid } = await import("./layout-grid");

test("narrow editing keeps block selection available from the keyboard", () => {
  const select = mock(() => {});
  const ui = render(
    <SheetLayoutGrid
      section={{ id: "main", columns: 1, items: ["status"] }}
      editing
      renderItem={(id) => id}
      onSelect={select}
    />,
  );
  try {
    const block = ui.getByRole("button", { name: "Select status" });
    block.focus();
    expect(document.activeElement).toBe(block);
    fireEvent.keyDown(block, { key: "Enter" });
    expect(select).toHaveBeenCalledWith("status");
  } finally {
    ui.unmount();
  }
});

test("keyboard activation selects a block without moving or resizing it", () => {
  const bounds = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 672, 200),
  );
  const select = mock(() => {});
  const change = mock(() => {});
  const ui = render(
    <SheetLayoutGrid
      section={{ id: "main", columns: 1, items: ["status"] }}
      editing
      renderItem={(id) => id}
      onSelect={select}
      onChange={change}
    />,
  );
  try {
    const resize = ui.getByRole("button", { name: "Resize status" });
    resize.focus();
    fireEvent.keyDown(resize, { key: " " });
    expect(select).toHaveBeenCalledWith("status");
    select.mockClear();
    const block = ui.getByRole("group", { name: "Arrange status" });
    block.focus();
    fireEvent.keyDown(block, { key: "Enter" });
    expect(select).toHaveBeenCalledWith("status");
    expect(change).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
    bounds.mockRestore();
  }
});
