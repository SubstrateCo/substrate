import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { expect, test } from "bun:test";

const { render } = await import("@testing-library/react");
const { StatusInspector } = await import("./workflow-inspector");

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
