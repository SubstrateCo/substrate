import "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("./chart", () => ({ Sparkline: () => null }));
const { SelectView } = await import("./components");
const { JSONUIProvider, useStateValue } = await import("@json-render/react");

afterEach(cleanup);

test("choosing an empty catalog option updates the value and emits change once", () => {
  const events: string[] = [];
  function BoundSelect() {
    const value = useStateValue<string>("/choice");
    return (
      <SelectView
        element={{
          type: "Select",
          props: {
            label: "Choice",
            value,
            options: [
              { value: "", label: "Empty choice" },
              { value: "other", label: "Other" },
            ],
          },
        }}
        bindings={{ value: "/choice" }}
        emit={(event) => events.push(event)}
        on={() => ({ emit: () => {}, shouldPreventDefault: false, bound: false })}
      />
    );
  }
  const view = render(
    <JSONUIProvider registry={{}} initialState={{ choice: "other" }}>
      <BoundSelect />
    </JSONUIProvider>,
  );

  fireEvent.keyDown(view.getByRole("combobox", { name: "Choice" }), { key: "ArrowDown" });
  fireEvent.click(view.getByRole("option", { name: "Empty choice" }));

  expect(view.getByRole("combobox", { name: "Choice" }).textContent).toBe("Empty choice");
  expect(events).toEqual(["change"]);
});
