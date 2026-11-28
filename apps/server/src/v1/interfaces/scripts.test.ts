import {
  interfaceDefinition,
  type interfaceScripts,
} from "@substrate/contracts/interfaces/definition";
import { ValidationError } from "@substrate/database";

import { requireRunnableInterface } from "./scripts";
import { expect, test } from "bun:test";
import type { z } from "zod";

const spec = {
  root: "page",
  elements: { page: { type: "Button", props: { label: "Go" }, on: { press: { action: "go" } } } },
};

function failure(scripts: z.input<typeof interfaceScripts>) {
  try {
    requireRunnableInterface(interfaceDefinition.parse({ spec, scripts }));
  } catch (error) {
    return error;
  }
  return undefined;
}

test("a definition whose scripts compile passes", () => {
  expect(failure({ load: "return { ready: true }", actions: { go: "return {}" } })).toBeUndefined();
});

test("syntax errors and spec problems are reported together, each with its location", () => {
  const error = failure({ load: "return (", actions: { other: "return {}" } });
  expect(error).toBeInstanceOf(ValidationError);
  const message = String(error);
  for (const location of ['spec.elements.page.on.press: Unknown action "go"', "scripts.load:"])
    expect(message).toContain(location);
});
