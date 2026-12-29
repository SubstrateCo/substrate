import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import "@/components/test-support";
import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { expect, test } from "bun:test";
const { ConfiguredTaskFields } = await import("./configured-task-fields");
const { useConfiguredTaskDraft } = await import("./use-configured-task-draft");
const editable = () => true;

function fixture() {
  const configuration = {
    ...standardTaskConfiguration("00000000-0000-4000-8000-000000000010"),
    revision: 4,
    catalogRevision: 2,
    extensionSchemaVersion: 9,
  };
  configuration.fields = [{ id: "estimate", name: "Estimate", type: "number" }];
  configuration.catalog.variants[0]!.fields = [
    { fieldId: "estimate", required: true, defaultValue: 0 },
  ];
  return configuration;
}

test("required markers do not rescan the variant for every input", () => {
  const configuration = fixture();
  let reads = 0;
  configuration.fields = Array.from({ length: 20 }, (_, i) => ({
    id: `field${i}`,
    name: `Field ${i}`,
    type: "number",
  }));
  configuration.catalog.variants[0]!.fields = configuration.fields.map(({ id }, i) => ({
    get fieldId() {
      reads++;
      return id;
    },
    required: i % 2 === 0,
  }));
  const hook = renderHook(() => useConfiguredTaskDraft(configuration, editable));
  reads = 0;
  const view = render(
    <ConfiguredTaskFields
      configuration={configuration}
      draft={hook.result.current}
      disabled={false}
    />,
  );
  try {
    expect(view.getAllByLabelText(/Field \d+ \(required\)/)).toHaveLength(10);
    expect(reads).toBeLessThanOrEqual(4 * configuration.fields.length);
  } finally {
    view.unmount();
    hook.unmount();
  }
});

test("task creation never submits linked fields or lookups as scalar defaults", () => {
  const configuration = fixture();
  configuration.fields.push(
    { id: "work", name: "Work", type: "relation", target: "task", multiple: true },
    { id: "reviewer", name: "Reviewer", type: "people", multiple: false },
    {
      id: "result",
      name: "Result",
      type: "lookup",
      referenceFieldId: "work",
      targetFieldId: "title",
    },
  );
  configuration.catalog.variants[0]!.fields.push(
    ...["work", "reviewer", "result"].map((fieldId) => ({ fieldId, defaultValue: "stale" })),
  );
  const hook = renderHook(() => useConfiguredTaskDraft(configuration, editable));
  const view = render(
    <ConfiguredTaskFields
      configuration={configuration}
      draft={hook.result.current}
      disabled={false}
    />,
  );
  try {
    expect(view.queryByRole("textbox")).toBeNull();
    act(() => {
      expect(hook.result.current.write()?.extensions?.set).toEqual({ estimate: 0 });
    });
  } finally {
    view.unmount();
    hook.unmount();
  }
});

test("creation explains a missing required field even when its control is unavailable", () => {
  const configuration = fixture();
  const hook = renderHook(() => useConfiguredTaskDraft(configuration, (id) => id !== "estimate"));
  act(() => {
    expect(hook.result.current.write()).toBeUndefined();
  });
  expect(hook.result.current.error?.message).toContain("required field is unavailable");
  hook.unmount();
});

test("retiring an optional field suppresses defaults and preserves typed values until restored", () => {
  const configuration = fixture();
  configuration.catalog.variants[0]!.fields[0]!.required = false;
  let available = false;
  const hook = renderHook(() =>
    useConfiguredTaskDraft(configuration, (id) => available || id !== "estimate"),
  );
  let write: ReturnType<typeof hook.result.current.write>;
  act(() => {
    write = hook.result.current.write();
  });
  expect(write!.extensions).toBeUndefined();
  available = true;
  hook.rerender();
  act(() => hook.result.current.setValue("estimate", 5));
  available = false;
  hook.rerender();
  act(() => {
    write = hook.result.current.write();
  });
  expect(write).toBeUndefined();
  expect(hook.result.current.error?.message).toContain("unavailable");
  available = true;
  hook.rerender();
  expect(hook.result.current.values.estimate).toBe(5);
  hook.unmount();
});

test("configured task creation uses extension schema version independently of configuration revision", () => {
  const configuration = fixture();
  const hook = renderHook(() => useConfiguredTaskDraft(configuration, editable));
  let write: ReturnType<typeof hook.result.current.write>;
  act(() => {
    write = hook.result.current.write();
  });
  expect(write!.variant?.expectedRevision).toBe(2);
  expect(write!.extensions).toEqual({
    expectedSchemaVersion: 9,
    expectedVersion: 0,
    set: { estimate: 0 },
  });
  act(() => hook.result.current.setValue("estimate", undefined));
  act(() => {
    write = hook.result.current.write();
  });
  expect(write).toBeUndefined();
  expect(hook.result.current.invalid).toEqual(["estimate"]);
  const view = render(
    <ConfiguredTaskFields
      configuration={configuration}
      draft={hook.result.current}
      disabled={false}
    />,
  );
  expect(
    view.getByRole("spinbutton", { name: "Estimate (required)", description: "Enter estimate." }),
  ).toBeDefined();
  view.unmount();
  hook.unmount();
});

test("layout-only task configuration keeps native creation without a variant write", () => {
  const configuration = { ...fixture(), catalogRevision: 0, fields: [] };
  const hook = renderHook(() => useConfiguredTaskDraft(configuration, editable));
  expect(hook.result.current.enabled).toBe(false);
  let write: ReturnType<typeof hook.result.current.write>;
  act(() => {
    write = hook.result.current.write();
  });
  expect(write).toEqual({});
  hook.unmount();
});

test("configured task creation cannot start in a restricted workflow's later state", () => {
  const configuration = fixture();
  const lifecycle = configuration.catalog.lifecycles[0]!;
  lifecycle.transitions = [];
  const hook = renderHook(() =>
    useConfiguredTaskDraft(configuration, editable, lifecycle.states[1]!.id),
  );
  expect(hook.result.current.stateId).toBe(lifecycle.initialStateId);
  expect(hook.result.current.states.map((state) => state.id)).toEqual([lifecycle.initialStateId]);
  hook.unmount();
});

test("configured task creation hides a single type and shows the scalar default", () => {
  const configuration = fixture();
  function Fields() {
    const draft = useConfiguredTaskDraft(configuration, editable);
    return <ConfiguredTaskFields configuration={configuration} draft={draft} disabled={false} />;
  }
  const view = render(<Fields />);
  expect(view.queryByLabelText("Type")).toBeNull();
  const input = view.getByLabelText("Estimate (required)");
  if (!(input instanceof HTMLInputElement)) throw new Error("Expected a scalar input");
  expect(input.value).toBe("0");
  view.unmount();
});

test("configured task checkbox labels toggle boolean drafts without changing scalar defaults", () => {
  const configuration = fixture();
  configuration.fields.push({ id: "review", name: "Review complete", type: "boolean" });
  configuration.catalog.variants[0]!.fields.push({
    fieldId: "review",
    required: true,
    defaultValue: false,
  });
  function Fields() {
    const draft = useConfiguredTaskDraft(configuration, editable);
    return <ConfiguredTaskFields configuration={configuration} draft={draft} disabled={false} />;
  }
  const view = render(<Fields />);
  try {
    const checkbox = view.getByRole("checkbox", { name: "Review complete (required)" });
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(view.getByText("Review complete (required)"));
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(view.getByText("Review complete (required)"));
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    const estimate = view.getByLabelText("Estimate (required)");
    if (!(estimate instanceof HTMLInputElement)) throw new Error("Expected a scalar input");
    expect(estimate.value).toBe("0");
  } finally {
    view.unmount();
  }
});

test("configured task creation orders variant fields before name-sorted state-only fields after reload", () => {
  const configuration = fixture();
  configuration.fields = [
    { id: "brief", name: "Brief", type: "text" },
    { id: "zebra", name: "Zebra", type: "text" },
    { id: "estimate", name: "Estimate", type: "number" },
    { id: "alpha", name: "Alpha", type: "text" },
  ];
  configuration.catalog.variants[0]!.fields = [{ fieldId: "estimate" }, { fieldId: "brief" }];
  configuration.catalog.lifecycles[0]!.states[0]!.requiredFieldIds = ["zebra", "alpha"];
  function Fields() {
    const draft = useConfiguredTaskDraft(configuration, editable);
    return <ConfiguredTaskFields configuration={configuration} draft={draft} disabled={false} />;
  }
  const view = render(<Fields />);
  const order = () =>
    Array.from(view.container.querySelectorAll("input[id^='task-field-']")).map(
      (input) => input.id,
    );
  try {
    const expected = [
      "task-field-estimate",
      "task-field-brief",
      "task-field-alpha",
      "task-field-zebra",
    ];
    expect(order()).toEqual(expected);
    configuration.fields = configuration.fields.toReversed();
    view.rerender(<Fields />);
    expect(order()).toEqual(expected);
  } finally {
    view.unmount();
  }
});
