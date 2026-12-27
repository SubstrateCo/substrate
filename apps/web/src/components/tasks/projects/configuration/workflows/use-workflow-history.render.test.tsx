import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { useWorkflowHistory } from "./use-workflow-history";
import { newWorkflow } from "./workflow-model";
import { act, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";

function renderHistory() {
  return renderHook(() => {
    const [value, setValue] = useState(() => ({
      ...standardTaskConfiguration("00000000-0000-4000-8000-000000000000"),
      canEdit: true,
    }));
    return { value, setValue, ...useWorkflowHistory(value, setValue) };
  });
}

test("workflow history can undo creation and redo the same workflow and saved positions", () => {
  const ui = renderHistory();
  try {
    const initial = ui.result.current.value;
    const workflow = newWorkflow("Release");
    act(() =>
      ui.result.current.commit({
        ...initial,
        catalog: { ...initial.catalog, lifecycles: [...initial.catalog.lifecycles, workflow] },
        positions: { [workflow.initialStateId]: { x: 42, y: 64 } },
      }),
    );
    expect(ui.result.current.canUndo).toBe(true);
    act(() => ui.result.current.undo());
    expect(ui.result.current.value.catalog.lifecycles).toEqual(initial.catalog.lifecycles);
    expect(ui.result.current.value.positions).toEqual({});
    expect(ui.result.current.canRedo).toBe(true);
    act(() => ui.result.current.commit({ ...ui.result.current.value }));
    expect(ui.result.current.canUndo).toBe(false);
    expect(ui.result.current.canRedo).toBe(true);
    act(() => ui.result.current.redo());
    expect(ui.result.current.value.catalog.lifecycles.at(-1)).toEqual(workflow);
    expect(ui.result.current.value.positions[workflow.initialStateId]).toEqual({ x: 42, y: 64 });
  } finally {
    ui.unmount();
  }
});

test("workflow history keeps unrelated draft edits and clears redo when a new workflow change is made", () => {
  const ui = renderHistory();
  try {
    const initial = ui.result.current.value;
    act(() => ui.result.current.commit({ ...initial, positions: { state: { x: 10, y: 20 } } }));
    act(() =>
      ui.result.current.setValue((value) => ({
        ...value,
        fields: [{ id: "field", name: "Estimate", type: "number" }],
      })),
    );
    expect(ui.result.current.canUndo).toBe(true);
    act(() => ui.result.current.undo());
    expect(ui.result.current.value.fields).toEqual([
      { id: "field", name: "Estimate", type: "number" },
    ]);
    act(() =>
      ui.result.current.commit({
        ...ui.result.current.value,
        positions: { state: { x: 90, y: 80 } },
      }),
    );
    expect(ui.result.current.canRedo).toBe(false);
    expect(ui.result.current.value.positions.state).toEqual({ x: 90, y: 80 });
  } finally {
    ui.unmount();
  }
});

test("workflow history cannot restore a discarded draft after an external replacement", () => {
  const ui = renderHistory();
  try {
    const initial = ui.result.current.value;
    act(() => ui.result.current.commit({ ...initial, positions: { state: { x: 10, y: 20 } } }));
    act(() => ui.result.current.setValue(initial));
    expect(ui.result.current.canUndo).toBe(false);
    expect(ui.result.current.canRedo).toBe(false);
    act(() => ui.result.current.undo());
    expect(ui.result.current.value.positions).toEqual({});
  } finally {
    ui.unmount();
  }
});

test("workflow history refuses mutations after edit access is revoked", () => {
  const ui = renderHistory();
  try {
    const initial = ui.result.current.value;
    act(() => ui.result.current.commit({ ...initial, positions: { state: { x: 10, y: 20 } } }));
    act(() => ui.result.current.setValue((value) => ({ ...value, canEdit: false })));
    expect(ui.result.current.canUndo).toBe(false);
    act(() => ui.result.current.undo());
    act(() => ui.result.current.commit(initial));
    expect(ui.result.current.value.positions.state).toEqual({ x: 10, y: 20 });
    expect(ui.result.current.value.canEdit).toBe(false);
  } finally {
    ui.unmount();
  }
});
