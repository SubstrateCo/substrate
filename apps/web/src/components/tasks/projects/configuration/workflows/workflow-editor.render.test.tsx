import "@/components/test-support";
import {
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { fireEvent, render, within } = await import("@testing-library/react");
await mock.module("./workflow-canvas", () => ({ WorkflowCanvas: () => null }));
const { WorkflowEditor } = await import("./workflow-editor");
const { TaskWorkflows } = await import("../task-workflows");
const wrapper = await appProviders();
const fieldId = "00000000-0000-4000-8000-000000000099";

function fixture(): ProjectTaskConfiguration {
  const value = standardTaskConfiguration("00000000-0000-4000-8000-000000000001");
  return {
    ...value,
    canEdit: true,
    fields: [{ id: fieldId, name: "Estimate", type: "number" }],
    catalog: {
      ...value.catalog,
      lifecycles: value.catalog.lifecycles.map((workflow) => ({ ...workflow, transitions: [] })),
    },
  };
}

function setup(initial = fixture(), list = false) {
  let current = initial;
  function Editor() {
    const [value, setValue] = useState(initial);
    const change = (next: ProjectTaskConfiguration) => {
      current = next;
      setValue(next);
    };
    return list ? (
      <TaskWorkflows value={value} onChange={change} />
    ) : (
      <WorkflowEditor value={value} workflow={value.catalog.lifecycles[0]!} onChange={change} />
    );
  }
  return { ui: render(<Editor />, { wrapper }), value: () => current };
}

test("workflow manual controls create a directed transition through the secondary disclosure", () => {
  const { ui, value } = setup();
  try {
    fireEvent.click(ui.getByRole("button", { name: "Keyboard and manual controls" }));
    fireEvent.click(ui.getByRole("button", { name: "Add transition manually" }));
    fireEvent.click(ui.getByRole("button", { name: "Add transition" }));
    const workflow = value().catalog.lifecycles[0]!;
    expect(workflow.transitions).toEqual([
      { from: workflow.states[0]!.id, to: workflow.states[1]!.id },
    ]);
  } finally {
    ui.unmount();
  }
});

test("workflow manual controls retain status editing and transition requirements without canvas interactions", () => {
  const initial = fixture();
  const workflow = initial.catalog.lifecycles[0]!;
  const from = workflow.states[0]!.id;
  const to = workflow.states[1]!.id;
  workflow.transitions = [{ from, to }];
  const { ui, value } = setup(initial);
  try {
    fireEvent.click(ui.getByRole("button", { name: "Keyboard and manual controls" }));
    fireEvent.click(
      within(ui.getByRole("group", { name: "Select a workflow status" })).getByRole("button", {
        name: /Not started/,
      }),
    );
    fireEvent.change(ui.getByLabelText("Status name"), { target: { value: "Ready" } });
    expect(value().catalog.lifecycles[0]!.states[0]!.name).toBe("Ready");
    fireEvent.click(ui.getByRole("button", { name: "Edit transition from Ready to In progress" }));
    fireEvent.click(ui.getByRole("checkbox", { name: "Estimate" }));
    expect(value().catalog.lifecycles[0]!.transitions).toEqual([
      { from, to, requiredFieldIds: [fieldId] },
    ]);
  } finally {
    ui.unmount();
  }
});

test("workflow toolbar creation remains available in an empty catalog and can be undone and redone", () => {
  const initial = fixture();
  initial.catalog.lifecycles = [];
  initial.catalog.variants = [];
  const { ui, value } = setup(initial, true);
  try {
    fireEvent.click(ui.getByRole("button", { name: "New workflow" }));
    const created = value().catalog.lifecycles[0]!;
    expect(created.states).toHaveLength(5);
    fireEvent.click(ui.getByRole("button", { name: "Undo workflow change" }));
    expect(value().catalog.lifecycles).toEqual([]);
    fireEvent.click(ui.getByRole("button", { name: "Redo workflow change" }));
    expect(value().catalog.lifecycles).toEqual([created]);
  } finally {
    ui.unmount();
  }
});

test("status creation reopens details, keeps focus on invalid input and undoes the status and position together", () => {
  const initial = fixture();
  const workflow = initial.catalog.lifecycles[0]!;
  const { ui, value } = setup(initial, true);
  try {
    fireEvent.click(ui.getByRole("button", { name: `Open workflow ${workflow.name}` }));
    fireEvent.click(ui.getByRole("button", { name: "Hide details" }));
    fireEvent.click(ui.getByRole("button", { name: "Add status" }));
    const input = ui.getByRole("textbox", { name: "Status name" });
    fireEvent.change(input, { target: { value: " NOT STARTED " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(value().catalog.lifecycles[0]).toEqual(workflow);
    fireEvent.change(input, { target: { value: "Ready for launch" } });
    fireEvent.click(ui.getByRole("button", { name: "Create status" }));
    const added = value().catalog.lifecycles[0]!.states.at(-1)!;
    expect(added.name).toBe("Ready for launch");
    expect(value().catalog.lifecycles[0]!.states).toEqual([...workflow.states, added]);
    expect(value().positions[added.id]).toBeDefined();
    expect(value().fields).toEqual([{ id: fieldId, name: "Estimate", type: "number" }]);
    fireEvent.click(ui.getByRole("button", { name: "Undo workflow change" }));
    expect(value().catalog.lifecycles[0]).toEqual(workflow);
    expect(value().positions).toEqual(initial.positions);
  } finally {
    ui.unmount();
  }
});
