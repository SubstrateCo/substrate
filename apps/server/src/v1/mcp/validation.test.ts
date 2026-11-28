import { ValidationError } from "@substrate/database";

import { validateWorkspaceToolCall } from "./validation";
import { expect, test } from "bun:test";

const definition = {
  spec: { root: "page", elements: { page: { type: "Separator" } } },
  scripts: { load: "return (" },
};

test("interface creation and updates through either transport still require runnable scripts", () => {
  expect(() =>
    validateWorkspaceToolCall("create_interface", {
      requestId: crypto.randomUUID(),
      name: "Broken",
      definition,
    }),
  ).toThrow(ValidationError);
  expect(() =>
    validateWorkspaceToolCall("update_interface", {
      requestId: crypto.randomUUID(),
      interfaceId: crypto.randomUUID(),
      expectedVersion: 1,
      definition,
    }),
  ).toThrow(ValidationError);
});

test("renaming an interface does not require resending its definition", () => {
  expect(() =>
    validateWorkspaceToolCall("update_interface", {
      requestId: crypto.randomUUID(),
      interfaceId: crypto.randomUUID(),
      expectedVersion: 1,
      name: "Renamed",
    }),
  ).not.toThrow();
});
