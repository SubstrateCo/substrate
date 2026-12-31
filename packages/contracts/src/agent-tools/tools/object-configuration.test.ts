import { toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

test("configuration tools remain available to agents and assistants", () => {
  for (const name of ["read_object_configuration", "publish_object_configuration"] as const) {
    expect(toolCallPolicy(name, "agent")).toBe("allow");
    expect(toolCallPolicy(name, "external")).toBe("allow");
  }
});
