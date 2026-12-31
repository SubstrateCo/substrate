import { harnessMcpServerSchema, mcpConnectionSchema } from "./connections.ts";
import { expect, test } from "bun:test";

const remote = {
  id: "tools",
  name: "Tools",
  url: "https://tools.example.com/mcp",
};

test("remote connections and harness servers reject case-insensitive duplicate plain headers", () => {
  for (const transport of ["http", "sse"] as const) {
    for (const schema of [mcpConnectionSchema, harnessMcpServerSchema]) {
      const duplicate = schema.safeParse({
        ...remote,
        transport,
        headers: { "X-Test": "one", "x-test": "two" },
      });
      expect(duplicate.success).toBe(false);
      if (!duplicate.success)
        expect(duplicate.error.issues).toContainEqual(
          expect.objectContaining({ path: ["headers", "x-test"], message: "Use each name once." }),
        );
      expect(
        schema.safeParse({
          ...remote,
          transport,
          headers: { "X-Test": "one", "X-Other": "two" },
        }).success,
      ).toBe(true);
    }
  }
});

test("remote connections reject repeated secret headers and plain-secret collisions", () => {
  expect(
    mcpConnectionSchema.safeParse({
      ...remote,
      transport: "http",
      headers: { "X-Test": "one" },
      secretHeaders: ["Authorization"],
    }).success,
  ).toBe(true);
  for (const settings of [
    { headers: { "X-Test": "one" }, secretHeaders: ["x-test"] },
    { secretHeaders: ["Authorization", "authorization"] },
  ]) {
    const result = mcpConnectionSchema.safeParse({ ...remote, transport: "http", ...settings });
    expect(result.success).toBe(false);
    if (!result.success)
      expect(result.error.issues).toContainEqual(
        expect.objectContaining({ message: "Use each name once." }),
      );
  }
});

test("stdio environment names remain case-sensitive across plain and secret settings", () => {
  const stdio = {
    id: "tools",
    name: "Tools",
    transport: "stdio",
    command: "tools",
    environment: { TEST: "one", test: "two" },
    secretEnvironment: ["Test"],
  };
  expect(mcpConnectionSchema.safeParse(stdio).success).toBe(true);
  const duplicate = mcpConnectionSchema.safeParse({ ...stdio, secretEnvironment: ["TEST"] });
  expect(duplicate.success).toBe(false);
  if (!duplicate.success)
    expect(duplicate.error.issues).toContainEqual(
      expect.objectContaining({ path: ["secretEnvironment", 0], message: "Use each name once." }),
    );
});
