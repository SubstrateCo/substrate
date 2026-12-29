import "@/components/test-support";
import type { PickedRecipient } from "@substrate/contracts/people/picker";

import { useState } from "react";

import { expect, test } from "bun:test";

const { fireEvent, render } = await import("@testing-library/react");
const { PeoplePicker } = await import("./people-picker");

test("arrow selection at the recipient limit moves focus to the chip and removal returns it", () => {
  function Picker() {
    const [value, setValue] = useState<PickedRecipient[]>([]);
    return (
      <PeoplePicker
        id="recipients"
        people={[
          { id: "ada", name: "Ada", email: "ada@example.test" },
          { id: "bob", name: "Bob", email: "bob@example.test" },
        ]}
        value={value}
        onValueChange={setValue}
        onPendingTextChange={() => {}}
        max={1}
        invalid={false}
      />
    );
  }
  const view = render(<Picker />);
  const input = view.getByRole("combobox");
  input.focus();
  fireEvent.keyDown(input, { key: "ArrowUp" });
  fireEvent.keyDown(input, { key: "Enter" });
  const chip = view.getByRole("button", { name: "Remove Bob" });
  expect(document.activeElement).toBe(chip);
  fireEvent.click(chip);
  expect(document.activeElement).toBe(view.getByRole("combobox"));
});
