import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import "@/components/test-support";
import { useState } from "react";

import { AppsContext } from "@/components/workspace/apps/organization-apps-context";
import { expect, spyOn, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const { TaskFields } = await import("./task-fields");

function choose(view: ReturnType<typeof render>, label: string, name: string) {
  fireEvent.keyDown(view.getByRole("combobox", { name: label }), { key: "ArrowDown" });
  fireEvent.click(view.getByRole("option", { name }));
}

function inputValue(element: HTMLElement) {
  if (!(element instanceof HTMLInputElement)) throw new Error("Expected an input");
  return element.value;
}

function editor(
  canManageFields: boolean,
  options: { draftType?: boolean; assigned?: boolean; fields?: number } = {},
) {
  const configuration = {
    ...standardTaskConfiguration(crypto.randomUUID()),
    canEdit: true,
  };
  const fieldId = crypto.randomUUID();
  configuration.fields = [{ id: fieldId, name: "Estimate", type: "number" }];
  if (options.assigned)
    configuration.catalog.variants[0]!.fields = [{ fieldId, required: true, defaultValue: 3 }];
  for (let index = 1; index < (options.fields ?? 1); index++) {
    const id = crypto.randomUUID();
    configuration.fields.push({ id, name: `Field ${index}`, type: "text" });
    configuration.catalog.variants[0]!.fields.push({ fieldId: id });
  }
  const saved = structuredClone(configuration);
  if (options.draftType) saved.catalog.variants = [];
  let current = configuration;
  function Editor() {
    const [value, setValue] = useState(configuration);
    return (
      <TaskFields
        value={value}
        canManageFields={canManageFields}
        savedValue={saved}
        onChange={(next) => {
          current = next;
          setValue(next);
        }}
      />
    );
  }
  return { view: render(<Editor />), current: () => current, configuration, fieldId };
}

test("search filters the ordered field list without sorting it again", () => {
  const { view, configuration } = editor(true, { fields: 10 });
  const sorts = spyOn(configuration.fields, "toSorted");
  try {
    fireEvent.change(view.getByRole("searchbox"), { target: { value: "Field 9" } });
    expect(view.getByText("Field 9")).toBeDefined();
    expect(view.queryByText("Field 8")).toBeNull();
    expect(sorts).not.toHaveBeenCalled();
  } finally {
    sorts.mockRestore();
    view.unmount();
  }
});

test("task field permissions keep definitions admin-only while project owners can assign existing fields to new types", () => {
  const { view, current, configuration, fieldId } = editor(false, { draftType: true });
  try {
    expect(view.queryByRole("button", { name: "New field" })).toBeNull();
    expect(view.getByLabelText("Field name").closest("fieldset")?.disabled).toBe(true);
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Not allowed" } });
    expect(current().fields).toEqual(configuration.fields);

    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    fireEvent.click(view.getByRole("checkbox", { name: "Required for Task" }));
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "3" } });

    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId, required: true, defaultValue: 3 },
    ]);
    expect(current().fields).toEqual(configuration.fields);
  } finally {
    view.unmount();
  }
});

test("requirement and default edits preserve the first field's place among assigned fields", () => {
  const { view, current, fieldId } = editor(true, { draftType: true, assigned: true, fields: 2 });
  const second = current().catalog.variants[0]!.fields[1]!;
  try {
    fireEvent.click(view.getByRole("checkbox", { name: "Required for Task" }));
    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId, required: false, defaultValue: 3 },
      second,
    ]);
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "7" } });
    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId, required: false, defaultValue: 7 },
      second,
    ]);
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "" } });
    expect(current().catalog.variants[0]!.fields).toEqual([{ fieldId, required: false }, second]);
  } finally {
    view.unmount();
  }
});

test("the 50th field can be added but capacity blocks further additions without blocking edits", () => {
  const { view, current } = editor(true, { fields: 49 });
  try {
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    expect(current().fields).toHaveLength(50);
    expect(view.getByRole("button", { name: "New field" }).matches(":disabled")).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    expect(current().fields).toHaveLength(50);
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Last field" } });
    expect(current().fields[49]!.name).toBe("Last field");
    expect(view.getByText(/Field limit reached.*Edit an existing field/)).toBeDefined();
  } finally {
    view.unmount();
  }
});

test("People supports one or many workspace members and switching back removes its settings", () => {
  const { view, current } = editor(true, { draftType: true });
  try {
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    const original = current().fields[1]!;
    choose(view, "Field type", "People");
    expect(current().fields[1]).toEqual({ ...original, type: "people", multiple: false });
    expect(view.queryByLabelText("Default value for Task")).toBeNull();
    choose(view, "Allow", "Multiple people");
    expect(current().fields[1]).toEqual({ ...original, type: "people", multiple: true });
    choose(view, "Field type", "Text");
    expect(current().fields[1]).toEqual(original);
    expect(current().catalog.variants[0]!.fields).toEqual([{ fieldId: original.id }]);
  } finally {
    view.unmount();
  }
});

test("relations keep one active target and lookups use only saved relations and authorized fields", () => {
  const initial = { ...standardTaskConfiguration(crypto.randomUUID()), canEdit: true };
  let saved = initial;
  let current = initial;
  function Editor() {
    const [value, setValue] = useState(initial);
    return (
      <AppsContext
        value={{
          ready: true,
          error: null,
          retry: () => {},
          enabled: () => true,
          entityEnabled: (type) => type === "task" || type === "company",
        }}
      >
        <TaskFields
          value={value}
          savedValue={saved}
          canManageFields
          onChange={(next) => {
            current = next;
            setValue(next);
          }}
        />
      </AppsContext>
    );
  }
  const view = render(<Editor />);
  try {
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Clients" } });
    const id = current.fields[0]!.id;
    choose(view, "Field type", "Relation");
    fireEvent.keyDown(view.getByLabelText("Related record type"), { key: "ArrowDown" });
    expect(view.queryByRole("option", { name: "Contacts" })).toBeNull();
    fireEvent.click(view.getByRole("option", { name: "Companies" }));
    expect(current.fields[0]).toEqual({
      id,
      name: "Clients",
      type: "relation",
      target: "company",
      multiple: false,
    });
    choose(view, "Field type", "Multiple relations");
    expect(current.fields[0]).toEqual({
      id,
      name: "Clients",
      type: "relation",
      target: "company",
      multiple: true,
    });
    fireEvent.keyDown(view.getByLabelText("Field type"), { key: "ArrowDown" });
    expect(view.getByRole("option", { name: "Lookup" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(view.getByRole("option", { name: "Multiple relations" }));
    saved = {
      ...current,
      lookupTargets: [
        {
          referenceFieldId: id,
          fields: [
            { id: "name", label: "Name" },
            { id: "website", label: "Website" },
          ],
        },
      ],
    };
    view.rerender(<Editor />);
    expect(view.getByLabelText("Related record type").closest("fieldset")?.disabled).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    const lookupId = current.fields[1]!.id;
    choose(view, "Field type", "Lookup");
    choose(view, "Field to show", "Website");
    expect(current.fields[1]).toEqual({
      id: lookupId,
      name: "New field",
      type: "lookup",
      referenceFieldId: id,
      targetFieldId: "website",
    });
    expect(view.getByText(/read-only list/)).toBeTruthy();
    expect(view.queryByLabelText("Required for Task")).toBeNull();
    expect(view.queryByLabelText("Default value for Task")).toBeNull();
    expect(current.fields[0]).toEqual(saved.fields[0]!);
  } finally {
    view.unmount();
  }
});

test("saved assignments and requirements are locked but defaults remain editable", () => {
  const { view, current, fieldId } = editor(true, { assigned: true });
  try {
    expect(view.getByRole("checkbox", { name: "Applies to Task" }).matches(":disabled")).toBe(true);
    expect(view.getByRole("checkbox", { name: "Required for Task" }).matches(":disabled")).toBe(
      true,
    );
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "5" } });
    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId, required: true, defaultValue: 5 },
    ]);
  } finally {
    view.unmount();
  }
});

test("temporary draft unassignment restores requirements and defaults", () => {
  const { view, current, fieldId } = editor(true, { draftType: true });
  try {
    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    fireEvent.click(view.getByRole("checkbox", { name: "Required for Task" }));
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "8" } });
    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    expect(current().catalog.variants[0]!.fields).toEqual([]);
    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId, required: true, defaultValue: 8 },
    ]);
  } finally {
    view.unmount();
  }
});

test("search does not lose selection or draft edits and new fields become selected", () => {
  const { view, current } = editor(true);
  try {
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Effort" } });
    fireEvent.change(view.getByLabelText("Find a field"), { target: { value: "missing" } });
    expect(view.getByText("No matching fields.")).toBeTruthy();
    expect(inputValue(view.getByLabelText("Field name"))).toBe("Effort");
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    expect(inputValue(view.getByLabelText("Field name"))).toBe("New field");
    expect(inputValue(view.getByLabelText("Find a field"))).toBe("");
    expect(current().fields[0]!.name).toBe("Effort");
  } finally {
    view.unmount();
  }
});

test("task field type changes require clearing defaults, including temporarily unchecked assignments", () => {
  const { view, current } = editor(true);
  try {
    fireEvent.click(view.getByRole("button", { name: "New field" }));
    const created = current().fields[1]!;
    expect(view.getByRole("checkbox", { name: "Required for Task" }).matches(":disabled")).toBe(
      true,
    );
    fireEvent.change(view.getByLabelText("Default value for Task"), {
      target: { value: "Keep me" },
    });
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Estimate Number" }));
    fireEvent.click(view.getByRole("button", { name: "New field Text" }));
    fireEvent.click(view.getByRole("checkbox", { name: "Applies to Task" }));
    expect(current().catalog.variants[0]!.fields).toEqual([
      { fieldId: created.id, defaultValue: "Keep me" },
    ]);
    fireEvent.change(view.getByLabelText("Default value for Task"), { target: { value: "" } });
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(false);
    expect(current().fields[0]!.name).toBe("Estimate");
  } finally {
    view.unmount();
  }
});

test("task field permissions allow workspace field managers to create and rename definitions", () => {
  const { view, current } = editor(true);
  try {
    expect(view.getByLabelText("Field name").closest("fieldset")?.disabled).toBe(false);
    fireEvent.change(view.getByLabelText("Field name"), { target: { value: "Effort" } });
    expect(current().fields[0]!.name).toBe("Effort");

    fireEvent.click(view.getByRole("button", { name: "New field" }));
    const created = current().fields[1]!;
    expect(created.name).toBe("New field");
    expect(current().catalog.variants[0]!.fields).toEqual([{ fieldId: created.id }]);
  } finally {
    view.unmount();
  }
});

test("task field baseline keeps fields and types from other shared draft tabs editable", () => {
  const saved = { ...standardTaskConfiguration(crypto.randomUUID()), canEdit: true };
  const draft = structuredClone(saved);
  const fieldId = crypto.randomUUID();
  draft.fields = [{ id: fieldId, name: "Launch brief", type: "text" }];
  draft.catalog.variants.push({
    id: crypto.randomUUID(),
    name: "Launch",
    fields: [{ fieldId }],
  });
  let changed = draft;
  const view = render(
    <TaskFields
      value={draft}
      savedValue={saved}
      canManageFields
      onChange={(next) => {
        changed = next;
      }}
    />,
  );
  try {
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(false);
    expect(view.getByRole("checkbox", { name: "Required for Task" }).matches(":disabled")).toBe(
      true,
    );
    expect(view.getByRole("checkbox", { name: "Required for Launch" }).matches(":disabled")).toBe(
      false,
    );
    fireEvent.click(view.getByRole("checkbox", { name: "Required for Launch" }));
    expect(changed.catalog.variants[1]!.fields).toEqual([{ fieldId, required: true }]);
    expect(changed.layouts).toBe(draft.layouts);
    expect(saved.fields).toEqual([]);
  } finally {
    view.unmount();
  }
});

test("task field baseline refresh during a conflict preserves the local draft", () => {
  const saved = { ...standardTaskConfiguration(crypto.randomUUID()), canEdit: true };
  const draft = structuredClone(saved);
  const fieldId = crypto.randomUUID();
  draft.fields = [{ id: fieldId, name: "Local brief", type: "text" }];
  draft.catalog.variants[0]!.fields = [{ fieldId, defaultValue: "Local default" }];
  const latest = structuredClone(draft);
  latest.revision = 1;
  latest.fields[0]!.name = "Remote brief";
  latest.catalog.variants[0]!.fields[0]!.defaultValue = "Remote default";
  const changes: unknown[] = [];
  const onChange = (next: typeof draft) => {
    changes.push(next);
  };
  const view = render(
    <TaskFields value={draft} savedValue={saved} canManageFields onChange={onChange} />,
  );
  try {
    view.rerender(
      <TaskFields value={draft} savedValue={latest} canManageFields onChange={onChange} />,
    );
    expect(inputValue(view.getByLabelText("Field name"))).toBe("Local brief");
    expect(inputValue(view.getByLabelText("Default value for Task"))).toBe("Local default");
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    expect(view.getByRole("checkbox", { name: "Applies to Task" }).matches(":disabled")).toBe(true);
    expect(changes).toEqual([]);
    expect(draft.revision).toBe(0);
    view.rerender(
      <TaskFields value={latest} savedValue={latest} canManageFields onChange={onChange} />,
    );
    expect(inputValue(view.getByLabelText("Field name"))).toBe("Remote brief");
    expect(inputValue(view.getByLabelText("Default value for Task"))).toBe("Remote default");
  } finally {
    view.unmount();
  }
});

test("task field navigation uses display names rather than definition storage order", () => {
  const value = { ...standardTaskConfiguration(crypto.randomUUID()), canEdit: true };
  value.fields = [
    { id: crypto.randomUUID(), name: "Zulu", type: "text" },
    { id: crypto.randomUUID(), name: "Alpha", type: "text" },
  ];
  const view = render(
    <TaskFields value={value} savedValue={value} canManageFields onChange={() => {}} />,
  );
  const order = () =>
    Array.from(
      view.getByRole("navigation", { name: "Custom fields" }).querySelectorAll("button"),
    ).map((button) => button.querySelector("span")?.textContent);
  try {
    expect(order()).toEqual(["Alpha", "Zulu"]);
    expect(inputValue(view.getByLabelText("Field name"))).toBe("Alpha");
    const reloaded = { ...value, fields: value.fields.toReversed() };
    view.rerender(
      <TaskFields value={reloaded} savedValue={reloaded} canManageFields onChange={() => {}} />,
    );
    expect(order()).toEqual(["Alpha", "Zulu"]);
    expect(inputValue(view.getByLabelText("Field name"))).toBe("Alpha");
  } finally {
    view.unmount();
  }
});

test("task field long names remain searchable and selectable without granting read-only edits", () => {
  const value = { ...standardTaskConfiguration(crypto.randomUUID()), canEdit: false };
  const longName = `Release${"Readiness".repeat(16)}FinalReview`;
  const fieldId = crypto.randomUUID();
  value.fields = [
    { id: crypto.randomUUID(), name: "Alpha", type: "text" },
    { id: fieldId, name: longName, type: "text" },
  ];
  value.catalog.variants[0]!.fields = [{ fieldId }];
  const changes: unknown[] = [];
  const view = render(
    <TaskFields
      value={value}
      savedValue={value}
      canManageFields={false}
      onChange={(next) => {
        changes.push(next);
      }}
    />,
  );
  try {
    const search = view.getByRole("searchbox", { name: "Find a field" });
    expect(search.matches(":disabled")).toBe(false);
    fireEvent.change(search, { target: { value: "FinalReview" } });
    const entry = view.getByRole("button", { name: `${longName} Text` });
    expect(entry.matches(":disabled")).toBe(false);
    fireEvent.click(entry);
    expect(entry.getAttribute("aria-current")).toBe("page");
    expect(view.getByRole("heading", { name: longName }).textContent).toBe(longName);
    const name = view.getByLabelText("Field name");
    expect(inputValue(name)).toBe(longName);
    expect(name.closest("fieldset")?.disabled).toBe(true);
    expect(view.getByLabelText("Field type").closest("fieldset")?.disabled).toBe(true);
    expect(view.getByRole("checkbox", { name: "Applies to Task" }).matches(":disabled")).toBe(true);
    expect(view.getByRole("checkbox", { name: "Required for Task" }).matches(":disabled")).toBe(
      true,
    );
    expect(view.getByLabelText("Default value for Task").closest("fieldset")?.disabled).toBe(true);
    fireEvent.change(name, { target: { value: "Not permitted" } });
    expect(changes).toEqual([]);
    expect(value.fields[1]!.name).toBe(longName);
  } finally {
    view.unmount();
  }
});
