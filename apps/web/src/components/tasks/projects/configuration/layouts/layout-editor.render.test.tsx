import "@/components/test-support";
import {
  standardTaskConfiguration,
  type ProjectTaskConfiguration,
} from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { taskDisplayFields } from "../../../task-fields";
import { UnavailableTaskFields, unavailableTaskFields } from "../unavailable-fields";
import { appProviders } from "@/components/test-support";
import { afterAll, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

const { fireEvent, render, within } = await import("@testing-library/react");
const { TaskLayouts } = await import("../task-layouts");
const { LayoutEditor } = await import("./layout-editor");
const { LayoutPreview, TaskLayoutSampleBlock } = await import("./layout-preview");
const { sampleTaskContent } = await import("./layout-samples");
const wrapper = await appProviders();
const bounds = spyOn(HTMLElement.prototype, "getBoundingClientRect");
beforeEach(() => bounds.mockReturnValue(new DOMRect(0, 0, 672, 200)));
afterAll(() => bounds.mockRestore());

function configuration(): ProjectTaskConfiguration {
  const value = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
  value.canEdit = true;
  value.layouts[0]!.sections[0]!.items = ["status", "description"];
  return value;
}

function setup(initial = configuration()) {
  const changed = mock((_value: ProjectTaskConfiguration) => {});
  function Harness() {
    const [value, setValue] = useState(initial);
    return (
      <TaskLayouts
        value={value}
        onChange={(next) => {
          setValue(next);
          changed(next);
        }}
      />
    );
  }
  return { ui: render(<Harness />, { wrapper }), changed, initial };
}

describe("task layout live editor", () => {
  test("refreshing assignments preserves the sample type without scanning for a new default", () => {
    const value = configuration();
    const layout = value.layouts[0]!;
    value.catalog.variants.push({ id: "bug", name: "Bug", fields: [] });
    const tree = (layoutByVariant: Record<string, string>) => (
      <LayoutEditor
        layout={layout}
        configuration={{ ...value, layoutByVariant }}
        onChange={() => {}}
        onDuplicate={() => {}}
        onClose={() => {}}
      />
    );
    const ui = render(tree({ bug: layout.id }), { wrapper });
    const reads = mock(() => undefined);
    try {
      ui.rerender(tree(new Proxy({}, { get: reads })));
      expect(ui.getByRole("button", { name: "Sample content settings" }).textContent).toContain(
        "Bug",
      );
      expect(reads).not.toHaveBeenCalled();
    } finally {
      ui.unmount();
    }
  });

  test("the 100th layout can be added but capacity blocks creation and duplication, not edits", () => {
    const initial = configuration();
    initial.layouts = Array.from({ length: 99 }, (_, index) => ({
      ...structuredClone(initial.layouts[0]!),
      id: crypto.randomUUID(),
      name: `Layout ${index + 1}`,
    }));
    const { ui, changed } = setup(initial);
    try {
      fireEvent.click(ui.getByRole("button", { name: "New layout" }));
      expect(changed.mock.lastCall?.[0].layouts).toHaveLength(100);
      fireEvent.click(ui.getByRole("button", { name: "Layout settings" }));
      expect(ui.getByRole("button", { name: "Duplicate layout" }).matches(":disabled")).toBe(true);
      fireEvent.click(ui.getByRole("button", { name: "Duplicate layout" }));
      expect(changed.mock.calls).toHaveLength(1);
      fireEvent.change(ui.getByLabelText("Layout name"), { target: { value: "Last layout" } });
      expect(changed.mock.lastCall?.[0].layouts[99]!.name).toBe("Last layout");
      fireEvent.click(ui.getByRole("button", { name: "Layout settings" }));
      fireEvent.click(ui.getByRole("button", { name: "Close task layout editor" }));
      expect(ui.getByRole("button", { name: "New layout" }).matches(":disabled")).toBe(true);
      fireEvent.click(ui.getByRole("button", { name: "New layout" }));
      expect(changed.mock.lastCall?.[0].layouts).toHaveLength(100);
      expect(ui.getByText(/Layout limit reached.*Edit an existing layout/)).toBeDefined();
    } finally {
      ui.unmount();
    }
  });

  test("retired native and custom fields stay out of previews without losing their placements", () => {
    const value = configuration();
    value.fields = [{ id: "estimate", name: "Estimate", type: "number" }];
    const layout = value.layouts[0]!;
    const section = layout.sections[0]!;
    section.items = ["priority", "estimate", "assignee"];
    const read = (id: string) => ["assigneeActorEntityId", "parentTaskEntityId"].includes(id);
    const { unavailable } = unavailableTaskFields(value, taskDisplayFields(read), read, null);
    const tree = (hidden: Set<string>) => (
      <UnavailableTaskFields value={hidden}>
        <LayoutPreview layout={layout} configuration={value} />
      </UnavailableTaskFields>
    );
    const ui = render(tree(unavailable), { wrapper });
    try {
      expect(ui.queryByText("Estimate")).toBeNull();
      expect(ui.queryByText("Priority")).toBeNull();
      expect(ui.getByText("Assignee")).toBeDefined();
      expect(ui.getByText("Review release notes")).toBeDefined();
      expect(ui.queryByText("1/2")).toBeNull();
      ui.rerender(tree(new Set()));
      expect(ui.getByText("1/2")).toBeDefined();
      expect(ui.getByText("Estimate")).toBeDefined();
      expect(ui.getByText("Priority")).toBeDefined();
      expect(section.items).toEqual(["priority", "estimate", "assignee"]);
    } finally {
      ui.unmount();
    }
  });
  test("grid edits and undo redo update the shared draft without losing unrelated configuration", async () => {
    const { ui, changed, initial } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      const block = await ui.findByRole("group", { name: "Arrange status" });
      fireEvent.keyDown(block, { key: "ArrowDown" });
      expect(changed.mock.lastCall?.[0].layouts[0]!.sections[0]!.placements?.status?.y).toBe(1);
      expect(changed.mock.lastCall?.[0].catalog).toEqual(initial.catalog);
      expect(changed.mock.lastCall?.[0].layoutByVariant).toEqual(initial.layoutByVariant);
      fireEvent.click(ui.getByRole("button", { name: "Undo layout change" }));
      expect(changed.mock.lastCall?.[0].layouts).toEqual(initial.layouts);
      fireEvent.click(ui.getByRole("button", { name: "Redo layout change" }));
      expect(changed.mock.lastCall?.[0].layouts[0]!.sections[0]!.placements?.status?.y).toBe(1);
      const beforeClose = changed.mock.calls.length;
      fireEvent.click(ui.getByRole("button", { name: "Close task layout editor" }));
      expect(changed.mock.calls.length).toBe(beforeClose);
    } finally {
      ui.unmount();
    }
  });

  test("Escape clears selection before closing and history shortcuts leave text edits alone", async () => {
    const { ui, changed, initial } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      const block = await ui.findByRole("group", { name: "Arrange status" });
      fireEvent.keyDown(block, { key: "ArrowDown" });
      fireEvent.keyDown(block, { key: "Escape" });
      expect(ui.queryByRole("region", { name: "Block settings" })).toBeNull();
      const search = ui.getByLabelText("Search blocks");
      fireEvent.keyDown(search, { key: "z", ctrlKey: true });
      expect(changed.mock.calls).toHaveLength(1);
      fireEvent.keyDown(block, { key: "z", ctrlKey: true });
      expect(changed.mock.lastCall?.[0].layouts).toEqual(initial.layouts);
      fireEvent.keyDown(block, { key: "z", metaKey: true, shiftKey: true });
      expect(changed.mock.lastCall?.[0].layouts[0]!.sections[0]!.placements?.status?.y).toBe(1);
    } finally {
      ui.unmount();
    }
  });

  test("preview and sheet width never write to the project draft and preview hides editor chrome", async () => {
    const { ui, changed } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      await ui.findByLabelText("Search blocks");
      fireEvent.click(ui.getByRole("button", { name: "Preview task sheet" }));
      fireEvent.click(ui.getByRole("radio", { name: "Narrow" }));
      expect(ui.getByTestId("task-layout-editor").getAttribute("data-width")).toBe("narrow");
      expect(ui.getByTestId("task-layout-editor").getAttribute("data-preview")).toBe("true");
      expect(ui.queryByLabelText("Search blocks")).toBeNull();
      expect(ui.queryByRole("button", { name: "Layout settings" })).toBeNull();
      expect(ui.queryByRole("group", { name: "Arrange status" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Back to layout editor" }));
      expect(ui.getByRole("group", { name: "Arrange status" })).toBeDefined();
      expect(changed.mock.calls).toHaveLength(0);
    } finally {
      ui.unmount();
    }
  });

  test("read-only layouts open without mutation controls", async () => {
    const value = configuration();
    value.canEdit = false;
    const { ui, changed } = setup(value);
    try {
      expect(ui.getByRole("button", { name: "New layout" }).hasAttribute("disabled")).toBe(true);
      fireEvent.click(ui.getByRole("button", { name: "View layout Standard" }));
      await ui.findByTestId("task-layout-editor");
      expect(ui.queryByLabelText("Search blocks")).toBeNull();
      expect(ui.queryByRole("group", { name: "Arrange status" })).toBeNull();
      expect(changed.mock.calls).toHaveLength(0);
    } finally {
      ui.unmount();
    }
  });

  test("typed samples preserve zero and false defaults from the selected task type", () => {
    const value = configuration();
    value.fields = [
      { id: "estimate", name: "Estimate", type: "number" },
      { id: "approved", name: "Approved", type: "boolean" },
    ];
    const variant = {
      ...value.catalog.variants[0]!,
      fields: [
        { fieldId: "estimate", defaultValue: 0 },
        { fieldId: "approved", defaultValue: false },
      ],
    };
    const ui = render(
      <>
        <TaskLayoutSampleBlock id="estimate" configuration={value} variant={variant} />
        <TaskLayoutSampleBlock id="approved" configuration={value} variant={variant} />
      </>,
      { wrapper },
    );
    try {
      expect(ui.getByText("0")).toBeDefined();
      const checkbox = ui.getByRole("checkbox", { name: "Approved" });
      expect(checkbox.getAttribute("data-state")).toBe("unchecked");
      expect(checkbox.hasAttribute("disabled")).toBe(true);
    } finally {
      ui.unmount();
    }
  });

  test("moving a block to Other fields and sections keeps it visible in the live preview and remains undoable", async () => {
    const { ui, changed } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("group", { name: "Arrange status" }));
      expect(ui.queryByRole("button", { name: "Hide block" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Move to Other fields and sections" }));
      expect(changed.mock.lastCall?.[0].layouts[0]!.sections[0]!.items).toEqual(["description"]);
      fireEvent.click(ui.getByRole("button", { name: "Preview task sheet" }));
      const fallback = ui
        .getByRole("heading", { name: "Other fields and sections" })
        .closest("section")!;
      expect(within(fallback).getByText("Status")).toBeDefined();
      expect(within(fallback).getByText("Not started")).toBeDefined();
      fireEvent.click(ui.getByRole("button", { name: "Back to layout editor" }));
      fireEvent.click(ui.getByRole("button", { name: "Undo layout change" }));
      expect(ui.getByRole("group", { name: "Arrange status" })).toBeDefined();
    } finally {
      ui.unmount();
    }
  });

  test("preview retains omitted native and applicable custom fields but excludes fields from other task types", () => {
    const value = configuration();
    value.fields = [
      { id: "estimate", name: "Estimate", type: "number" },
      { id: "external", name: "External reference", type: "text" },
    ];
    value.catalog.variants[0]!.fields = [{ fieldId: "estimate", defaultValue: 3 }];
    value.catalog.variants.push({
      id: "external-type",
      name: "External work",
      fields: [{ fieldId: "external" }],
    });
    value.layouts[0]!.sections[0]!.items = ["status", "external"];
    const ui = render(
      <LayoutPreview
        layout={value.layouts[0]!}
        configuration={value}
        variant={value.catalog.variants[0]}
      />,
      { wrapper },
    );
    try {
      const fallback = ui
        .getByRole("heading", { name: "Other fields and sections" })
        .closest("section")!;
      expect(within(fallback).getByText("Estimate")).toBeDefined();
      expect(within(fallback).getByText("3")).toBeDefined();
      expect(within(fallback).getByText("Assignee")).toBeDefined();
      expect(within(fallback).getByText("Description")).toBeDefined();
      expect(ui.queryByText("External reference")).toBeNull();
      expect(ui.getAllByText("Status")).toHaveLength(1);
    } finally {
      ui.unmount();
    }
  });

  test("preview custom field order survives definition reload and retains explicit sheet order", () => {
    const value = configuration();
    value.fields = [
      { id: "first", name: "First field", type: "text" },
      { id: "placed", name: "Placed field", type: "text" },
      { id: "second", name: "Second field", type: "text" },
    ];
    const variant = value.catalog.variants[0]!;
    variant.fields = [{ fieldId: "second" }, { fieldId: "first" }, { fieldId: "placed" }];
    value.layouts[0]!.sections[0]!.items = ["placed"];
    const tree = () => (
      <LayoutPreview layout={value.layouts[0]!} configuration={value} variant={variant} />
    );
    const ui = render(tree(), { wrapper });
    const order = () =>
      ui.getAllByText(/^(Placed|Second|First) field$/).map((node) => node.textContent);
    try {
      expect(order()).toEqual(["Placed field", "Second field", "First field"]);
      value.fields = value.fields.toReversed();
      ui.rerender(tree());
      expect(order()).toEqual(["Placed field", "Second field", "First field"]);
      expect(value.layouts[0]!.sections[0]!.items).toEqual(["placed"]);
    } finally {
      ui.unmount();
    }
  });

  test("preview uses the native collapsed Labels disclosure without writing to the project draft", async () => {
    const { ui, changed } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("button", { name: "Preview task sheet" }));
      const labels = ui.getByRole("button", { name: "Labels · 2" });
      expect(labels.getAttribute("aria-expanded")).toBe("false");
      expect(ui.queryByText("Release")).toBeNull();
      fireEvent.click(labels);
      expect(labels.getAttribute("aria-expanded")).toBe("true");
      expect(ui.getByText("Release")).toBeDefined();
      expect(ui.getByText("Product")).toBeDefined();
      expect(changed.mock.calls).toHaveLength(0);
    } finally {
      ui.unmount();
    }
  });

  test("cross-section drag atomically moves the block with its saved size and can be undone", async () => {
    const value = configuration();
    const section = value.layouts[0]!.sections[0]!;
    section.items = ["status"];
    section.placements = { status: { x: 4, y: 2, w: 5, h: 3 } };
    value.layouts[0]!.sections.push({
      id: "work",
      name: "Work",
      columns: 1,
      collapsed: false,
      items: ["description"],
      placements: { description: { x: 0, y: 0, w: 12, h: 4 } },
    });
    const { ui, changed } = setup(value);
    const hit = spyOn(document, "elementFromPoint");
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      const block = await ui.findByRole("group", { name: "Arrange status" });
      const target = ui
        .getByTestId("task-layout-canvas")
        .querySelector<HTMLElement>('[data-task-layout-section="work"]')!;
      hit.mockReturnValue(target);
      Object.assign(block, { setPointerCapture: () => {} });
      fireEvent.pointerDown(block, { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(block, { pointerId: 1, clientX: 0, clientY: 300 });
      expect(changed.mock.calls).toHaveLength(0);
      fireEvent.pointerUp(block, { pointerId: 1 });
      expect(changed.mock.calls).toHaveLength(1);
      const next = changed.mock.lastCall![0];
      expect(next.layouts[0]!.sections[0]!.items).toEqual([]);
      expect(next.layouts[0]!.sections[0]!.placements).toEqual({});
      expect(next.layouts[0]!.sections[1]!.items).toEqual(["description", "status"]);
      expect(next.layouts[0]!.sections[1]!.placements?.status).toEqual({ x: 0, y: 4, w: 5, h: 3 });
      expect(next.catalog).toEqual(value.catalog);
      fireEvent.click(ui.getByRole("button", { name: "Undo layout change" }));
      expect(changed.mock.lastCall![0].layouts).toEqual(value.layouts);
    } finally {
      hit.mockRestore();
      ui.unmount();
    }
  });

  test("sample content controls switch empty and long preview data without changing the project draft", async () => {
    const { ui, changed } = setup();
    const setItem = spyOn(window.localStorage, "setItem");
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("button", { name: "Preview task sheet" }));
      expect(ui.getByRole("heading", { name: "Prepare the next product release" })).toBeDefined();
      const selectMode = (name: string) => {
        fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
        fireEvent.keyDown(ui.getByRole("combobox", { name: "Sample content" }), {
          key: "ArrowDown",
        });
        fireEvent.click(ui.getByRole("option", { name }));
        fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
      };
      selectMode("Empty");
      expect(ui.getByRole("heading", { name: "Plan my week" })).toBeDefined();
      expect(ui.getByText("No priority")).toBeDefined();
      expect(ui.getAllByText("Not set").length).toBeGreaterThanOrEqual(2);
      expect(ui.queryByText("Release checklist.pdf")).toBeNull();
      expect(ui.queryByRole("heading", { name: "Subtasks" })).toBeNull();
      expect(ui.queryByRole("heading", { name: "Description" })).toBeNull();
      expect(ui.getByRole("button", { name: "Labels" }).getAttribute("aria-expanded")).toBe(
        "false",
      );
      selectMode("Long");
      expect(ui.getByRole("heading", { name: sampleTaskContent.long.title })).toBeDefined();
      const assignee = ui.getByText("Assignee").closest("dl")!;
      expect(within(assignee).getByText(sampleTaskContent.long.assignee)).toBeDefined();
      fireEvent.click(ui.getByRole("button", { name: "Show full description" }));
      expect(
        ui.getByText(
          /RELEASE_2027_INTERNATIONAL_CUSTOMER_EXPERIENCE_ACCESSIBILITY_AND_SUPPORT_HANDOVER_0123456789/,
        ),
      ).toBeDefined();
      expect(setItem.mock.calls).toHaveLength(0);
      expect(changed.mock.calls).toHaveLength(0);
      selectMode("Populated");
      expect(ui.getByRole("heading", { name: "Prepare the next product release" })).toBeDefined();
      expect(ui.getAllByText("Release checklist.pdf")).toHaveLength(2);
    } finally {
      setItem.mockRestore();
      ui.unmount();
    }
  });

  test("every sample mode retains global and selected-type fields and omits fields assigned only to other types", () => {
    const value = configuration();
    value.fields = [
      { id: "notes", name: "Personal notes", type: "text" },
      { id: "estimate", name: "Estimate", type: "number" },
      { id: "approved", name: "Approved", type: "boolean" },
      { id: "external", name: "External reference", type: "text" },
    ];
    value.catalog.variants[0]!.fields = [{ fieldId: "estimate" }, { fieldId: "approved" }];
    value.catalog.variants.push({
      id: "external-type",
      name: "External work",
      fields: [{ fieldId: "external" }],
    });
    for (const mode of ["populated", "empty", "long"] as const) {
      const ui = render(
        <LayoutPreview
          layout={value.layouts[0]!}
          configuration={value}
          variant={value.catalog.variants[0]}
          mode={mode}
        />,
        { wrapper },
      );
      try {
        expect(ui.getByText("Personal notes")).toBeDefined();
        expect(ui.getByText("Estimate")).toBeDefined();
        expect(ui.getByText("Approved")).toBeDefined();
        expect(ui.queryByText("External reference")).toBeNull();
        if (mode === "empty") expect(ui.getAllByText("Not set").length).toBeGreaterThanOrEqual(5);
        if (mode === "long") {
          expect(ui.getByText("-42.5")).toBeDefined();
          expect(ui.getByText(/Regional customer support handover:/)).toBeDefined();
        }
      } finally {
        ui.unmount();
      }
    }
  });

  test("empty edit blocks retain readable labels and disappear from the native preview", async () => {
    const value = standardTaskConfiguration("01000000-0000-7000-8000-000000000000");
    value.canEdit = true;
    const { ui, changed } = setup(value);
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      await ui.findByLabelText("Search blocks");
      expect(ui.queryAllByTestId("task-layout-empty-block")).toHaveLength(0);
      fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
      fireEvent.keyDown(ui.getByRole("combobox", { name: "Sample content" }), { key: "ArrowDown" });
      fireEvent.click(ui.getByRole("option", { name: "Empty" }));
      fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
      const placeholders = ui.getAllByTestId("task-layout-empty-block");
      expect(placeholders).toHaveLength(8);
      for (const label of [
        "Blockers",
        "Description",
        "Subtasks",
        "Linked records",
        "Attachments",
        "Source attachments",
        "Discussion",
        "Context",
      ]) {
        expect(placeholders.some((placeholder) => within(placeholder).queryByText(label))).toBe(
          true,
        );
      }
      fireEvent.click(ui.getByRole("button", { name: "Preview task sheet" }));
      expect(ui.queryAllByTestId("task-layout-empty-block")).toHaveLength(0);
      expect(ui.queryByRole("heading", { name: "Description" })).toBeNull();
      expect(ui.queryByRole("heading", { name: "Attachments" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Back to layout editor" }));
      expect(ui.getAllByTestId("task-layout-empty-block")).toHaveLength(8);
      expect(changed.mock.calls).toHaveLength(0);
    } finally {
      ui.unmount();
    }
  });

  test("sample type choices stay contextual and sample-only with no duplicate helper strip", async () => {
    const value = configuration();
    value.catalog.variants.push({ id: "bug", name: "Bug", fields: [] });
    const { ui, changed } = setup(value);
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      await ui.findByLabelText("Search blocks");
      expect(ui.queryByRole("combobox", { name: "Sample task type" })).toBeNull();
      expect(ui.queryByText("Live sample · Changes stay in the project draft")).toBeNull();
      expect(ui.queryByText("Select a block to move or resize it.")).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
      fireEvent.keyDown(ui.getByRole("combobox", { name: "Sample task type" }), {
        key: "ArrowDown",
      });
      fireEvent.click(ui.getByRole("option", { name: "Bug" }));
      fireEvent.click(ui.getByRole("button", { name: "Sample content settings" }));
      expect(ui.getByRole("button", { name: "Sample content settings" }).textContent).toContain(
        "Bug",
      );
      expect(changed.mock.calls).toHaveLength(0);
    } finally {
      ui.unmount();
    }
  });

  test("duplication stays in layout settings and Done returns to the shared draft without another write", async () => {
    const { ui, changed, initial } = setup();
    try {
      expect(ui.queryByRole("button", { name: "Duplicate Standard" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("button", { name: "Layout settings" }));
      fireEvent.click(ui.getByRole("button", { name: "Duplicate layout" }));
      expect(changed.mock.calls).toHaveLength(1);
      expect(changed.mock.lastCall![0].layouts.map((layout) => layout.name)).toEqual([
        "Standard",
        "Standard copy",
      ]);
      expect(changed.mock.lastCall![0].layoutByVariant).toEqual(initial.layoutByVariant);
      fireEvent.click(ui.getByRole("button", { name: "Done" }));
      expect(ui.queryByTestId("task-layout-editor")).toBeNull();
      expect(changed.mock.calls).toHaveLength(1);
      expect(ui.getByRole("button", { name: "Edit layout Standard copy" })).toBeDefined();
    } finally {
      ui.unmount();
    }
  });

  test("block details keep the accessible section move after a second section is added", async () => {
    const { ui, changed } = setup();
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("group", { name: "Arrange status" }));
      const details = ui.getByRole("region", { name: "Block settings" });
      expect(
        within(details).getByRole("button", { name: "Move to Other fields and sections" }),
      ).toBeDefined();
      expect(within(details).queryByRole("combobox", { name: "Section for Status" })).toBeNull();
      fireEvent.click(ui.getByRole("button", { name: "Section" }));
      fireEvent.click(ui.getByRole("group", { name: "Arrange status" }));
      const destination = ui.getByRole("combobox", { name: "Section for Status" });
      fireEvent.keyDown(destination, { key: "ArrowDown" });
      fireEvent.click(ui.getByRole("option", { name: "New section" }));
      expect(changed.mock.lastCall![0].layouts[0]!.sections[1]!.items).toContain("status");
      expect(changed.mock.lastCall![0].layouts[0]!.sections[0]!.items).not.toContain("status");
    } finally {
      ui.unmount();
    }
  });

  test("new narrative blocks start full width without changing existing user-defined spans", async () => {
    const value = configuration();
    const section = value.layouts[0]!.sections[0]!;
    section.items = ["status"];
    section.placements = { status: { x: 0, y: 0, w: 4, h: 2 } };
    const { ui, changed } = setup(value);
    try {
      fireEvent.click(ui.getByRole("button", { name: "Edit layout Standard" }));
      fireEvent.click(await ui.findByRole("button", { name: "Description" }));
      const next = changed.mock.lastCall![0].layouts[0]!.sections[0]!;
      expect(next.placements?.description).toEqual({ x: 0, y: 2, w: 12, h: 1 });
      expect(next.placements?.status).toEqual({ x: 0, y: 0, w: 4, h: 2 });
    } finally {
      ui.unmount();
    }
  });
});
