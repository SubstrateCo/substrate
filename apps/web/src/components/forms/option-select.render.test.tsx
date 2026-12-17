import "@/components/test-support";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { OptionSelect } = await import("./option-select");

afterEach(cleanup);

test("empty choices stay distinct from placeholders and arbitrary option values", () => {
  const changes: string[] = [];
  const options = [
    { value: "", label: "Not set" },
    { value: "__empty__", label: "Literal sentinel" },
    { value: "value:", label: "Literal prefix" },
  ];
  const view = render(
    <OptionSelect options={options} value="" onChange={(value) => changes.push(value)} />,
  );
  expect(view.getByRole("combobox").textContent).toBe("Not set");

  for (const option of options.slice(1).concat(options.slice(0, 1))) {
    fireEvent.keyDown(view.getByRole("combobox"), { key: "ArrowDown" });
    fireEvent.click(view.getByRole("option", { name: option.label }));
    expect(changes.at(-1)).toBe(option.value);
    view.rerender(
      <OptionSelect
        options={options}
        value={option.value}
        onChange={(value) => changes.push(value)}
      />,
    );
  }
  expect(changes).toEqual(["__empty__", "value:", ""]);
});

test("an unset catalog value does not select an available empty-string choice", () => {
  const view = render(
    <OptionSelect
      options={[{ value: "", label: "Empty choice" }]}
      value={null}
      placeholder="Choose…"
      onChange={() => {}}
    />,
  );
  expect(view.getByRole("combobox").textContent).toBe("Choose…");
});

test("an unset value shows the placeholder when no empty choice exists", () => {
  const view = render(
    <OptionSelect
      options={[{ value: "desktop", label: "Desktop" }]}
      value=""
      placeholder="Choose a desktop"
      onChange={() => {}}
    />,
  );
  expect(view.getByRole("combobox").textContent).toBe("Choose a desktop");
});
