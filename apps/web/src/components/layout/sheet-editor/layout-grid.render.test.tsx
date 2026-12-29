import "@/components/test-support";
import type { LayoutSection } from "./layout-grid-model";
import { fireEvent, render } from "@testing-library/react";
import { expect, mock, spyOn, test } from "bun:test";

const { SheetLayoutGrid } = await import("./layout-grid");

test("arrow keys move the block and both resize shortcuts keep its origin", () => {
  const bounds = spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 672, 200),
  );
  const changes: LayoutSection[] = [];
  const ui = render(
    <SheetLayoutGrid
      section={{ id: "main", columns: 2, items: ["status"] }}
      editing
      renderItem={(id) => id}
      onChange={(section) => changes.push(section)}
    />,
  );
  try {
    const block = ui.getByRole("group", { name: "Arrange status" });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(ui.getByRole("button", { name: "Resize status" }), { key: "ArrowRight" });
    expect(changes.map((section) => section.placements?.status)).toEqual([
      { x: 1, y: 0, w: 6, h: 1 },
      { x: 0, y: 0, w: 7, h: 1 },
      { x: 0, y: 0, w: 7, h: 1 },
    ]);
  } finally {
    ui.unmount();
    bounds.mockRestore();
  }
});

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
