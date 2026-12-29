import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { expect, test } from "bun:test";

const { render } = await import("@testing-library/react");
const { StatusInspector } = await import("./workflow-inspector");

test("required fields show stale selections without scanning every field per requirement", () => {
  const workflow = standardTaskConfiguration(crypto.randomUUID()).catalog.lifecycles[0]!;
  let reads = 0;
  const fields = Array.from({ length: 32 }, (_, i) => ({
    get id() {
      reads++;
      return `field-${i}`;
    },
    name: `Field ${i}`,
    type: "number" as const,
  }));
  const requiredFieldIds = [...fields.slice(16).map((field) => field.id), "removed"];
  reads = 0;
  const view = render(
    <StatusInspector
      workflow={workflow}
      state={{ ...workflow.states[1]!, requiredFieldIds }}
      fields={fields}
      editable
      onChange={() => {}}
    />,
  );
  try {
    expect(view.getByRole("checkbox", { name: "Unavailable field", checked: true })).toBeDefined();
    expect(view.getByRole("checkbox", { name: "Field 31", checked: true })).toBeDefined();
    expect(view.getByRole("checkbox", { name: "Field 0", checked: false })).toBeDefined();
    expect(reads).toBeLessThanOrEqual(8 * fields.length);
  } finally {
    view.unmount();
  }
});

test("only active status names conflict, including when a retired status is restored", () => {
  const workflow = standardTaskConfiguration(crypto.randomUUID()).catalog.lifecycles[0]!;
  const state = { ...workflow.states[1]!, name: ` ${workflow.states[0]!.name.toUpperCase()} ` };
  workflow.states[1] = state;
  const inspector = (retired: boolean) => (
    <StatusInspector
      workflow={workflow}
      state={{ ...state, retired }}
      fields={[]}
      editable
      onChange={() => {}}
    />
  );
  const view = render(inspector(true));
  try {
    expect(view.getByLabelText("Status name").getAttribute("aria-invalid")).toBe("false");
    expect(view.queryByText("Use a unique name for each active status.")).toBeNull();
    view.rerender(inspector(false));
    expect(view.getByLabelText("Status name").getAttribute("aria-invalid")).toBe("true");
    expect(view.getByText("Use a unique name for each active status.")).toBeDefined();
  } finally {
    view.unmount();
  }
});
