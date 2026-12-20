import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import "@/components/test-support";
import { expect, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const { TaskTypes } = await import("./task-types");

test("task type creation assigns the first layout when the default type has no assignment", () => {
  const value = standardTaskConfiguration(crypto.randomUUID());
  value.layoutByVariant = {};
  let changed = value;
  const view = render(
    <TaskTypes
      value={value}
      onChange={(next) => {
        changed = next;
      }}
    />,
  );
  try {
    expect(view.getByRole("combobox", { name: "Layout" }).textContent).toBe(value.layouts[0]!.name);
    fireEvent.click(view.getByRole("button", { name: "New task type" }));
    const created = changed.catalog.variants[1]!;
    expect(changed.layoutByVariant[created.id]).toBe(value.layouts[0]!.id);
    expect(created.lifecycleId).toBe(value.catalog.variants[0]!.lifecycleId);
    expect(value.catalog.variants).toHaveLength(1);
  } finally {
    view.unmount();
  }
});

test("task type creation inherits the default type's explicitly assigned layout", () => {
  const value = standardTaskConfiguration(crypto.randomUUID());
  const layout = { ...value.layouts[0]!, id: crypto.randomUUID(), name: "Launch layout" };
  value.layouts.push(layout);
  value.layoutByVariant[value.catalog.variants[0]!.id] = layout.id;
  let changed = value;
  const view = render(
    <TaskTypes
      value={value}
      onChange={(next) => {
        changed = next;
      }}
    />,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "New task type" }));
    expect(changed.layoutByVariant[changed.catalog.variants[1]!.id]).toBe(layout.id);
  } finally {
    view.unmount();
  }
});

test("task type layout choices contain only concrete layouts and preserve explicit assignments", () => {
  const value = standardTaskConfiguration(crypto.randomUUID());
  const layout = { ...value.layouts[0]!, id: crypto.randomUUID(), name: "Launch layout" };
  value.layouts.push(layout);
  value.layoutByVariant[value.catalog.variants[0]!.id] = layout.id;
  let changed = value;
  const view = render(
    <TaskTypes
      value={value}
      onChange={(next) => {
        changed = next;
      }}
    />,
  );
  try {
    fireEvent.keyDown(view.getByRole("combobox", { name: "Layout" }), { key: "ArrowDown" });
    expect(view.queryByRole("option", { name: "Default layout" }) === null).toBe(true);
    fireEvent.click(view.getByRole("option", { name: value.layouts[0]!.name }));
    expect(changed.layoutByVariant[value.catalog.variants[0]!.id]).toBe(value.layouts[0]!.id);
    expect(changed.layouts).toBe(value.layouts);
  } finally {
    view.unmount();
  }
});
