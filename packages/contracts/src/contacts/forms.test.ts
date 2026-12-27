import { toContactIdentifierFields } from "./forms";
import { expect, test } from "bun:test";

test("changing a phone identifier to email clears its old extension", () => {
  const fields = toContactIdentifierFields(
    { type: "email", value: " person@example.com ", label: " Work " },
    "123",
  );
  expect(fields).toEqual({
    type: "email",
    value: "person@example.com",
    label: "Work",
    extension: null,
  });
});

test("editing a phone keeps its extension and new phones have none", () => {
  const phone = { type: "phone", value: "+14155552671", label: "" } as const;
  expect(toContactIdentifierFields(phone, "123").extension).toBe("123");
  expect(toContactIdentifierFields(phone, null).extension).toBeNull();
});
