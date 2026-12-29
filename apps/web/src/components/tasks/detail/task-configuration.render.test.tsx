import "@/components/test-support";
import type { VariantMetadata } from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import type { ReactNode } from "react";

import { expect, mock, test } from "bun:test";

const { fireEvent, render: renderComponent } = await import("@testing-library/react");
const { TooltipProvider } = await import("@/components/ui/tooltip");
function render(ui: ReactNode) {
  return renderComponent(ui, { wrapper: TooltipProvider });
}
const { Button } = await import("@/components/ui/button");
const { Input } = await import("@/components/ui/input");
await mock.module("@/components/forms/option-select", () => ({
  OptionSelect: ({
    options,
    onChange,
    disabled,
    trigger,
  }: {
    value: string;
    options: { value: string; label: string; disabled?: boolean }[];
    onChange: (value: string) => void;
    disabled?: boolean;
    trigger: { "aria-label": string };
  }) => (
    <div role="group" aria-label={trigger["aria-label"]}>
      {options.map((option) => (
        <Button
          key={option.value}
          disabled={disabled || option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  ),
}));

const { TaskConfiguredLayout } = await import("./task-layout");
const { resolveTaskDetail } = await import("./resolve-task-detail");
const { TaskCustomField, TaskTypeProperty, TaskWorkflowProperty } =
  await import("./task-configuration-properties");
const configuration: ProjectTaskConfiguration = {
  catalog: {
    defaultVariantId: "type",
    variants: [{ id: "type", name: "Task", lifecycleId: "workflow", fields: [] }],
    lifecycles: [
      {
        id: "workflow",
        name: "Workflow",
        initialStateId: "open",
        states: [
          { id: "open", name: "Open", category: "not_started" },
          { id: "done", name: "Done", category: "completed", requiredFieldIds: ["resolution"] },
          { id: "unreachable", name: "Unreachable", category: "in_progress" },
        ],
        transitions: [{ from: "open", to: "done" }],
      },
    ],
  },
  revision: 7,
  catalogRevision: 4,
  extensionSchemaVersion: 2,
  layouts: [],
  layoutByVariant: {},
  positions: {},
  fields: [{ id: "resolution", name: "Resolution", type: "text" }],
  canEdit: true,
};
const variants: VariantMetadata = {
  catalog: configuration.catalog,
  revision: 4,
  selection: { variantId: "type", stateId: "open", revision: 4, version: 3 },
  availableStateIds: ["done"],
};
const task = { variants, extensions: { schemaVersion: 2, version: 7, values: {} } };
const resolved = (metadata: VariantMetadata) =>
  resolveTaskDetail(configuration, metadata, () => true, []);

test("configured sections fold and retain omitted controls without rendering duplicates", () => {
  const ui = render(
    <TaskConfiguredLayout
      layout={{
        id: "layout",
        name: "Sheet",
        sections: [
          {
            id: "main",
            name: "Main",
            columns: 2,
            collapsed: false,
            items: ["status", "status", "unknown"],
          },
          { id: "folded", name: "Folded", columns: 1, collapsed: true, items: ["description"] },
        ],
      }}
      items={{
        status: <Button>Status control</Button>,
        description: <p>Instructions</p>,
        resolution: <Input aria-label="Resolution" />,
      }}
    />,
  );
  try {
    expect(ui.getAllByRole("button", { name: "Status control" })).toHaveLength(1);
    expect(ui.getByLabelText("Resolution")).toBeDefined();
    expect(ui.queryByText("Instructions")).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Folded" }));
    expect(ui.getByText("Instructions")).toBeDefined();
  } finally {
    ui.unmount();
  }
});

test("workflow only offers reachable states and requires fields before transition", () => {
  const onChange = mock(() => {});
  const props = {
    task,
    workflow: resolved(variants).workflow!,
    canEdit: true,
    pending: false,
    onChange,
  };
  const ui = render(<TaskWorkflowProperty {...props} />);
  try {
    expect(ui.queryByRole("button", { name: "Unreachable" })).toBeNull();
    expect(
      ui.getByRole("button", { name: "Done · Requires Resolution" }).hasAttribute("disabled"),
    ).toBe(true);
    ui.rerender(
      <TaskWorkflowProperty
        {...props}
        task={{
          ...task,
          extensions: { ...task.extensions, values: { resolution: "Fixed" } },
        }}
      />,
    );
    fireEvent.click(ui.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledWith({
      variant: { stateId: "done", expectedRevision: 4, expectedVersion: 3 },
    });
  } finally {
    ui.unmount();
  }
});

test("custom field saves and clears use the latest scalar extension versions", () => {
  const onChange = mock(() => {});
  const props = {
    task,
    readable: true,
    canEdit: true,
    pending: false,
    onChange,
    field: configuration.fields[0]!,
  };
  const ui = render(<TaskCustomField {...props} />);
  try {
    const input = ui.getByLabelText("Resolution");
    fireEvent.input(input, { target: { value: "Fixed" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({
      extensions: { expectedSchemaVersion: 2, expectedVersion: 7, set: { resolution: "Fixed" } },
    });
    ui.rerender(
      <TaskCustomField
        {...props}
        task={{
          ...task,
          extensions: { schemaVersion: 2, version: 8, values: { resolution: "Fixed" } },
        }}
      />,
    );
    fireEvent.input(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({
      extensions: { expectedSchemaVersion: 2, expectedVersion: 8, clear: ["resolution"] },
    });
    ui.rerender(<TaskCustomField {...props} canEdit={false} />);
    expect(ui.queryByRole("textbox")).toBeNull();
  } finally {
    ui.unmount();
  }
});

test("custom text fields expose full multiline and unbroken values and save with current versions", () => {
  const longValue = `Release notes\n${"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".repeat(40)}\nReady for review`;
  const onChange = mock(() => {});
  const props = {
    task: {
      ...task,
      extensions: { schemaVersion: 2, version: 7, values: { resolution: longValue } },
    },
    readable: true,
    field: configuration.fields[0]!,
    canEdit: true,
    pending: false,
    onChange,
  };
  const ui = render(<TaskCustomField {...props} />);
  try {
    const input = ui.getByRole("textbox", { name: "Resolution" });
    if (!(input instanceof HTMLTextAreaElement)) throw new Error("Expected a multiline editor");
    expect(input.value).toBe(longValue);
    const edited = `${longValue}\nAccessibility review complete`;
    fireEvent.change(input, { target: { value: edited } });
    expect(input.isConnected).toBe(true);
    ui.rerender(
      <TaskCustomField
        {...props}
        task={{ ...props.task, extensions: { ...props.task.extensions, version: 8 } }}
      />,
    );
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({
      extensions: { expectedSchemaVersion: 2, expectedVersion: 8, set: { resolution: edited } },
    });
    ui.rerender(<TaskCustomField {...props} canEdit={false} />);
    expect(ui.queryByRole("textbox") === null).toBe(true);
    expect(ui.getByText(longValue, { normalizer: (text) => text }).textContent).toBe(longValue);
  } finally {
    ui.unmount();
  }
});

test("custom text editing keeps Escape cancellation, Enter save and pending protection", () => {
  const onChange = mock(() => {});
  const props = {
    task: {
      ...task,
      extensions: { schemaVersion: 2, version: 7, values: { resolution: "Saved" } },
    },
    readable: true,
    field: configuration.fields[0]!,
    canEdit: true,
    pending: false,
    onChange,
  };
  const ui = render(<TaskCustomField {...props} />);
  try {
    const input = ui.getByRole("textbox", { name: "Resolution" });
    if (!(input instanceof HTMLTextAreaElement)) throw new Error("Expected a multiline editor");
    fireEvent.change(input, { target: { value: "Discard me" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("Saved");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Updated\nwith details" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onChange).not.toHaveBeenCalled();
    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith({
      extensions: {
        expectedSchemaVersion: 2,
        expectedVersion: 7,
        set: { resolution: "Updated\nwith details" },
      },
    });
    onChange.mockClear();
    ui.rerender(<TaskCustomField {...props} pending />);
    expect(input.disabled).toBe(true);
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("custom numeric inline editing preserves zero and current extension versions", () => {
  const field = { id: "estimate", name: "Estimate", type: "number" as const };
  const onChange = mock(() => {});
  const props = {
    task: { ...task, extensions: { schemaVersion: 2, version: 7, values: { estimate: 2.5 } } },
    readable: true,
    field,
    canEdit: true,
    pending: false,
    onChange,
  };
  const ui = render(<TaskCustomField {...props} />);
  try {
    const input = ui.getByRole("spinbutton", { name: "Estimate" });
    if (!(input instanceof HTMLInputElement)) throw new Error("Expected a numeric editor");
    fireEvent.change(input, { target: { value: "0" } });
    ui.rerender(
      <TaskCustomField
        {...props}
        task={{ ...props.task, extensions: { ...props.task.extensions, version: 8 } }}
      />,
    );
    expect(input.value).toBe("0");
    fireEvent.blur(input);
    expect(onChange).toHaveBeenLastCalledWith({
      extensions: { expectedSchemaVersion: 2, expectedVersion: 8, set: { estimate: 0 } },
    });
    onChange.mockClear();
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("2.5");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    ui.rerender(<TaskCustomField {...props} canEdit={false} />);
    expect(ui.queryByRole("spinbutton") === null).toBe(true);
    expect(ui.getByText("2.5").textContent).toBe("2.5");
  } finally {
    ui.unmount();
  }
});

test.each([false, true])(
  "custom checkbox clear stays compact and accessible for stored %s",
  (checked) => {
    const field = {
      id: "approval",
      name: "Accessibility review and rollback rehearsal complete",
      type: "boolean" as const,
    };
    const onChange = mock(() => {});
    const props = {
      task: {
        ...task,
        extensions: { schemaVersion: 2, version: 7, values: { approval: checked } },
      },
      readable: true,
      field,
      canEdit: true,
      pending: false,
      onChange,
    };
    const ui = render(<TaskCustomField {...props} />);
    try {
      const checkbox = ui.getByRole("checkbox", { name: field.name });
      const clear = ui.getByRole("button", { name: `Clear ${field.name}` });
      fireEvent.click(checkbox);
      expect(onChange).toHaveBeenLastCalledWith({
        extensions: { expectedSchemaVersion: 2, expectedVersion: 7, set: { approval: !checked } },
      });
      fireEvent.click(clear);
      expect(onChange).toHaveBeenLastCalledWith({
        extensions: { expectedSchemaVersion: 2, expectedVersion: 7, clear: ["approval"] },
      });
      onChange.mockClear();
      ui.rerender(<TaskCustomField {...props} pending />);
      expect(checkbox.matches(":disabled")).toBe(true);
      expect(clear.matches(":disabled")).toBe(true);
      fireEvent.click(clear);
      expect(onChange).not.toHaveBeenCalled();
      ui.rerender(<TaskCustomField {...props} canEdit={false} />);
      expect(ui.queryByRole("button", { name: `Clear ${field.name}` }) === null).toBe(true);
      expect(ui.queryByRole("checkbox") === null).toBe(true);
      expect(ui.getByText(String(checked)).textContent).toBe(String(checked));
    } finally {
      ui.unmount();
    }
  },
);

test("one task type needs no selector, and read-only tasks expose no workflow write control", () => {
  const props = { task, canEdit: false, pending: false, onChange: mock(() => {}) };
  const { variant, workflow } = resolved(variants);
  const ui = render(
    <>
      <TaskTypeProperty {...props} catalog={variants.catalog} selected={variant} />
      <TaskWorkflowProperty {...props} workflow={workflow!} />
    </>,
  );
  try {
    expect(ui.queryByLabelText("Type")).toBeNull();
    expect(ui.queryByRole("group", { name: "Status" })).toBeNull();
    expect(ui.getByText("Open")).toBeDefined();
  } finally {
    ui.unmount();
  }
});

test("type changes use the selected task version rather than the configuration revision as a version", () => {
  const catalog = {
    ...configuration.catalog,
    variants: [
      { id: "type", name: "Task", fields: [] },
      { id: "issue", name: "Issue", fields: [] },
    ],
  };
  const onChange = mock(() => {});
  const ui = render(
    <TaskTypeProperty
      task={{ ...task, variants: { ...variants, catalog } }}
      catalog={catalog}
      selected={resolved({ ...variants, catalog }).variant}
      canEdit
      pending={false}
      onChange={onChange}
    />,
  );
  try {
    fireEvent.click(ui.getByRole("button", { name: "Issue" }));
    expect(onChange).toHaveBeenCalledWith({
      variant: { variantId: "issue", expectedRevision: 4, expectedVersion: 3 },
    });
  } finally {
    ui.unmount();
  }
});

test("lifecycle-backed task types explain unsupported conversion on demand without a write control", async () => {
  const catalog = {
    ...configuration.catalog,
    variants: [...configuration.catalog.variants, { id: "issue", name: "Issue", fields: [] }],
  };
  const onChange = mock(() => {});
  const ui = render(
    <TaskTypeProperty
      task={{ ...task, variants: { ...variants, catalog } }}
      catalog={catalog}
      selected={resolved({ ...variants, catalog }).variant}
      canEdit
      pending={false}
      onChange={onChange}
    />,
  );
  try {
    expect(ui.getByText("Task")).toBeDefined();
    const explanation = ui.getByRole("button", { name: "Task" });
    fireEvent.focus(explanation);
    expect((await ui.findByRole("tooltip")).textContent).toContain(
      "Workflow task types cannot be changed.",
    );
    expect(ui.queryByRole("group", { name: "Type" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Issue" })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    ui.unmount();
  }
});

test("a task without lifecycle membership does not display a default workflow state", () => {
  expect(resolved({ ...variants, selection: undefined }).workflow).toBeUndefined();
});

test("workflow controls wait for matching project and task revisions", () => {
  const stale = resolved({ ...variants, revision: 3 });
  expect(stale.waitingForWorkflow).toBe(true);
  expect(stale.workflow).toBeUndefined();
  expect(resolved(variants).workflow?.state.name).toBe("Open");
});

test("another type's fields stay out of the sheet and workflow hints", () => {
  const field = configuration.fields[0]!;
  const catalog = {
    ...configuration.catalog,
    variants: [
      ...configuration.catalog.variants,
      { id: "issue", name: "Issue", fields: [{ fieldId: field.id }] },
    ],
  };
  const { fields, workflow } = resolved({ ...variants, catalog });
  expect(fields).toHaveLength(0);
  const ui = render(
    <TaskWorkflowProperty
      task={task}
      workflow={workflow!}
      canEdit
      pending={false}
      onChange={mock()}
    />,
  );
  try {
    expect(
      ui.getByRole("button", { name: "Done · Requires an unavailable field" }).matches(":disabled"),
    ).toBe(true);
  } finally {
    ui.unmount();
  }
});

test("required native fields and false and zero extension values permit a reachable transition", () => {
  const catalog = {
    ...configuration.catalog,
    lifecycles: configuration.catalog.lifecycles.map((lifecycle) => ({
      ...lifecycle,
      transitions: [
        { from: "open", to: "done", requiredFieldIds: ["dueDate", "approved", "points"] },
      ],
    })),
  };
  const onChange = mock(() => {});
  const ui = render(
    <TaskWorkflowProperty
      task={{
        ...task,
        dueDate: "2026-12-20",
        variants: { ...variants, catalog },
        extensions: {
          ...task.extensions,
          values: { resolution: "Fixed", approved: false, points: 0 },
        },
      }}
      workflow={resolved({ ...variants, catalog }).workflow!}
      canEdit
      pending={false}
      onChange={onChange}
    />,
  );
  try {
    fireEvent.click(ui.getByRole("button", { name: "Done" }));
    expect(onChange).toHaveBeenCalledWith({
      variant: { stateId: "done", expectedRevision: 4, expectedVersion: 3 },
    });
  } finally {
    ui.unmount();
  }
});
