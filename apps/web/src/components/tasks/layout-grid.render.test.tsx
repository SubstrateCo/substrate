import "@/components/test-support";
import type { TaskLayoutSection } from "@substrate/contracts/tasks/layouts";

import { fireEvent, render } from "@testing-library/react";
import { afterAll, beforeEach, expect, mock, spyOn, test } from "bun:test";

const { SheetLayoutGrid: TaskLayoutGrid } =
  await import("@/components/layout/sheet-editor/layout-grid");
const { Button } = await import("@/components/ui/button");
const bounds = spyOn(HTMLElement.prototype, "getBoundingClientRect");
beforeEach(() => bounds.mockReturnValue(new DOMRect(0, 0, 672, 200)));
afterAll(() => bounds.mockRestore());
const section: TaskLayoutSection = {
  id: "main",
  name: "Task",
  columns: 2,
  collapsed: false,
  items: ["status", "description"],
};

test("layout grid keyboard movement saves the snap and reflows the collided block", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const ui = render(
    <TaskLayoutGrid section={section} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    fireEvent.keyDown(ui.getByRole("group", { name: "Arrange description" }), { key: "ArrowLeft" });
    expect(change).toHaveBeenCalledWith({
      ...section,
      placements: {
        description: { x: 5, y: 0, w: 6, h: 1 },
        status: { x: 0, y: 1, w: 6, h: 1 },
      },
    });
  } finally {
    ui.unmount();
  }
});

test("layout grid keyboard resize changes minimum height without removing content", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const ui = render(
    <TaskLayoutGrid section={section} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    fireEvent.keyDown(ui.getByRole("button", { name: "Resize description" }), { key: "ArrowDown" });
    expect(change.mock.calls[0]?.[0].placements?.description).toEqual({ x: 6, y: 0, w: 6, h: 2 });
    expect(ui.getByText("description")).toBeDefined();
    fireEvent.keyDown(ui.getByRole("group", { name: "Arrange status" }), {
      key: "ArrowDown",
      shiftKey: true,
    });
    expect(change.mock.calls[1]?.[0].placements?.status).toEqual({ x: 0, y: 0, w: 6, h: 2 });
  } finally {
    ui.unmount();
  }
});

test("live layout keeps native actions and cannot edit layout even with a callback", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const nativeAction = mock(() => {});
  const ui = render(
    <TaskLayoutGrid
      section={section}
      renderItem={(id) => <Button onClick={nativeAction}>{id}</Button>}
      onChange={change}
    />,
  );
  try {
    const status = ui.getByRole("button", { name: "status" });
    fireEvent.click(status);
    fireEvent.keyDown(status, { key: "ArrowDown", shiftKey: true });
    expect(nativeAction).toHaveBeenCalledTimes(1);
    expect(change).not.toHaveBeenCalled();
    expect(ui.queryByRole("button", { name: "Resize status" })).toBeNull();
  } finally {
    ui.unmount();
  }
});

test("layout grid drag commits only on release and Escape discards the destination", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const ui = render(
    <TaskLayoutGrid section={section} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    const block = ui.getByRole("group", { name: "Arrange status" });
    Object.assign(block, { setPointerCapture: () => {} });
    fireEvent.pointerDown(block, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(block, { pointerId: 1, clientX: 0, clientY: 48 });
    expect(change).not.toHaveBeenCalled();
    expect(fireEvent.keyDown(window, { key: "Escape" })).toBe(false);
    fireEvent.pointerUp(block, { pointerId: 1 });
    expect(change).not.toHaveBeenCalled();
    fireEvent.pointerDown(block, { button: 0, pointerId: 2, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(block, { pointerId: 2, clientX: 0, clientY: 48 });
    fireEvent.pointerUp(block, { pointerId: 2 });
    expect(change.mock.calls[0]?.[0].placements?.status).toEqual({ x: 0, y: 1, w: 6, h: 1 });
  } finally {
    ui.unmount();
  }
});

test("layout grid previews collision displacement and restores neighbors on reversal", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const placed = {
    ...section,
    placements: {
      status: { x: 0, y: 0, w: 12, h: 3 },
      description: { x: 0, y: 3, w: 12, h: 1 },
    },
  };
  const ui = render(
    <TaskLayoutGrid section={placed} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    const block = ui.getByRole("group", { name: "Arrange status" });
    const description = ui.getByRole("group", { name: "Arrange description" });
    Object.assign(block, { setPointerCapture: () => {} });
    fireEvent.pointerDown(block, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(block, { pointerId: 1, clientX: 0, clientY: 120 });
    expect(description.style.getPropertyValue("--task-grid-row")).toBe("7 / span 1");
    fireEvent.pointerMove(block, { pointerId: 1, clientX: 0, clientY: 160 });
    expect(block.style.getPropertyValue("--task-grid-row")).toBe("5 / span 3");
    expect(description.style.getPropertyValue("--task-grid-row")).toBe("4 / span 1");
    expect(change).not.toHaveBeenCalled();
    fireEvent.pointerUp(block, { pointerId: 1 });
    expect(change.mock.calls[0]?.[0].placements?.status?.y).toBe(4);
    expect(change.mock.calls[0]?.[0].placements?.status?.h).toBe(3);
  } finally {
    ui.unmount();
  }
});

test("resize ignores jitter and other pointers, then previews from the original edge", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const ui = render(
    <TaskLayoutGrid section={section} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    const handle = ui.getByRole("button", { name: "Resize status" });
    Object.assign(handle, { setPointerCapture: () => {} });
    const start = { button: 0, pointerId: 1, clientX: 330, clientY: 30 };
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, { ...start, clientX: 333 });
    fireEvent.pointerUp(handle, start);
    expect(change).not.toHaveBeenCalled();
    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, { ...start, clientX: 387, clientY: 70 });
    fireEvent.pointerUp(handle, { pointerId: 2 });
    expect(change).not.toHaveBeenCalled();
    expect(
      ui
        .getByRole("group", { name: "Arrange description" })
        .style.getPropertyValue("--task-grid-row"),
    ).toBe("3 / span 1");
    fireEvent.pointerUp(handle, { pointerId: 1 });
    expect(change.mock.calls[0]?.[0].placements?.status).toEqual({ x: 0, y: 0, w: 7, h: 2 });
  } finally {
    ui.unmount();
  }
});

test("library drops into an empty section use local grid coordinates", () => {
  const insert = mock((_id: string, _x: number, _y: number) => {});
  const ui = render(
    <TaskLayoutGrid
      section={{ ...section, items: [] }}
      editing
      renderItem={(id) => id}
      onInsert={insert}
    />,
  );
  try {
    const target = ui.container.querySelector<HTMLElement>("[data-task-layout-section]")!;
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("text/plain", "unrelated");
    const drop = () =>
      fireEvent(
        target,
        Object.assign(
          new MouseEvent("drop", {
            bubbles: true,
            cancelable: true,
            clientX: 350,
            clientY: 42,
          }),
          { dataTransfer },
        ),
      );
    drop();
    expect(insert).not.toHaveBeenCalled();
    dataTransfer.setData("application/x-sheet-block", "priority");
    expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    drop();
    expect(insert).toHaveBeenCalledWith("priority", 6, 1);
  } finally {
    ui.unmount();
  }
});

test("layout grid direct horizontal drag snaps in a 672px sheet without shrinking content height", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const placed = {
    ...section,
    placements: {
      status: { x: 0, y: 0, w: 6, h: 3 },
      description: { x: 6, y: 0, w: 6, h: 1 },
    },
  };
  const ui = render(
    <TaskLayoutGrid section={placed} editing renderItem={(id) => id} onChange={change} />,
  );
  try {
    const block = ui.getByRole("group", { name: "Arrange status" });
    Object.assign(block, { setPointerCapture: () => {} });
    fireEvent.pointerDown(block, { button: 0, pointerId: 1, clientX: 20, clientY: 10 });
    fireEvent.pointerMove(block, { pointerId: 1, clientX: 77, clientY: 10 });
    fireEvent.pointerUp(block, { pointerId: 1 });
    expect(change.mock.calls[0]?.[0].placements?.status).toEqual({ x: 1, y: 0, w: 6, h: 3 });
    expect(change.mock.calls[0]?.[0].placements?.description?.y).toBe(3);
  } finally {
    ui.unmount();
  }
});

test("narrow layout follows saved visual order and cannot make invisible arrangement edits", () => {
  bounds.mockReturnValue(new DOMRect(0, 0, 400, 200));
  const change = mock((_section: TaskLayoutSection) => {});
  const placed = {
    ...section,
    placements: {
      status: { x: 6, y: 2, w: 6, h: 1 },
      description: { x: 0, y: 0, w: 12, h: 2 },
    },
  };
  const ui = render(
    <TaskLayoutGrid
      section={placed}
      editing
      renderItem={(id) => <div data-testid="sample">{id}</div>}
      onChange={change}
    />,
  );
  try {
    expect(ui.getAllByTestId("sample").map((element) => element.textContent)).toEqual([
      "description",
      "status",
    ]);
    expect(ui.getByText("Widen the sheet to move or resize blocks.")).toBeDefined();
    expect(ui.queryByRole("group", { name: "Arrange status" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Resize status" })).toBeNull();
    fireEvent.keyDown(ui.getByText("status"), { key: "ArrowDown" });
    fireEvent.pointerDown(ui.getByText("status"), { button: 0, pointerId: 1 });
    fireEvent.pointerMove(ui.getByText("status"), { pointerId: 1, clientY: 100 });
    fireEvent.pointerUp(ui.getByText("status"), { pointerId: 1 });
    expect(change).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("dragging to a section target calls the cross-section callback instead of saving source geometry", () => {
  const change = mock((_section: TaskLayoutSection) => {});
  const move = mock((_id: string, _sectionId: string) => {});
  const ui = render(
    <>
      <TaskLayoutGrid
        section={section}
        editing
        renderItem={(id) => id}
        onChange={change}
        onMoveToSection={move}
      />
      <TaskLayoutGrid
        section={{ ...section, id: "other", items: [] }}
        editing
        renderItem={(id) => id}
        onChange={change}
      />
    </>,
  );
  const target = ui.container.querySelector<HTMLElement>('[data-task-layout-section="other"]')!;
  const hit = spyOn(document, "elementFromPoint").mockReturnValue(target);
  try {
    const block = ui.getByRole("group", { name: "Arrange status" });
    Object.assign(block, { setPointerCapture: () => {} });
    fireEvent.pointerDown(block, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(block, { pointerId: 1, clientX: 0, clientY: 300 });
    expect(target.hasAttribute("data-task-layout-drop-active")).toBe(true);
    fireEvent.pointerUp(block, { pointerId: 1 });
    expect(move).toHaveBeenCalledWith("status", "other");
    expect(change).not.toHaveBeenCalled();
    expect(target.hasAttribute("data-task-layout-drop-active")).toBe(false);
  } finally {
    hit.mockRestore();
    ui.unmount();
  }
});
