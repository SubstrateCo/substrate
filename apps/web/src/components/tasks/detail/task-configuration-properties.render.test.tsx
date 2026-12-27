import "@/components/test-support";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { expect, mock, test } from "bun:test";
const { fireEvent, render } = await import("@testing-library/react");
const { TaskCustomField } = await import("./task-configuration-properties");

for (const type of ["text", "number"] as const) {
  test(`${type} field keeps a local draft and blocks a conflicting remote update until canceled`, () => {
    const configuration = standardTaskConfiguration("00000000-0000-4000-8000-000000000010");
    const field = { id: "estimate", name: "Estimate", type };
    configuration.fields = [field];
    const onChange = mock();
    const editor = (value: string | number, version: number) => (
      <TaskCustomField
        field={field}
        configuration={configuration}
        task={{ extensions: { values: { estimate: value }, schemaVersion: 1, version } }}
        canEdit
        pending={false}
        onChange={onChange}
      />
    );
    const view = render(editor(type === "text" ? "Original" : 1, 1));
    try {
      const input = view.getByLabelText("Estimate");
      fireEvent.change(input, { target: { value: type === "text" ? "Draft" : "2" } });
      view.rerender(editor(type === "text" ? "Remote" : 3, 2));
      expect(view.getByDisplayValue(type === "text" ? "Draft" : "2")).toBeDefined();
      fireEvent.change(input, { target: { value: type === "text" ? "Original" : "1" } });
      expect(view.getByDisplayValue(type === "text" ? "Original" : "1")).toBeDefined();
      fireEvent.blur(input);
      expect(onChange).not.toHaveBeenCalled();
      expect(view.getByRole("alert").textContent).toContain("changed elsewhere");
      fireEvent.keyDown(input, { key: "Escape" });
      expect(view.getByDisplayValue(type === "text" ? "Remote" : "3")).toBeDefined();
      fireEvent.change(input, { target: { value: type === "text" ? "Resolved" : "4" } });
      fireEvent.blur(input);
      expect(onChange).toHaveBeenCalledWith({
        extensions: {
          expectedSchemaVersion: 1,
          expectedVersion: 2,
          set: { estimate: type === "text" ? "Resolved" : 4 },
        },
      });
    } finally {
      view.unmount();
    }
  });
}
