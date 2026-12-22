import { commandSchema } from "./runtime.ts";
import { expect, test } from "bun:test";

test("turn controls accept an optional nonnegative integer generation", () => {
  const scope = { organizationId: "org", sessionId: "session", turnId: crypto.randomUUID() };
  for (const command of [
    { ...scope, type: "steer", inputId: "item", text: "Stop" },
    { ...scope, type: "interrupt" },
    {
      ...scope,
      type: "cancel-work",
      target: { type: "terminal", sessionId: "native", terminalId: "logs" },
    },
  ] as const) {
    expect(commandSchema.parse(command)).toEqual(command);
    const scoped = { ...command, generation: 0 };
    expect(commandSchema.parse(scoped)).toEqual(scoped);
    expect(commandSchema.safeParse({ ...command, generation: -1 }).success).toBe(false);
    expect(commandSchema.safeParse({ ...command, generation: 1.5 }).success).toBe(false);
  }
});

test("commands cannot smuggle paths or catalog configuration", () => {
  const open = {
    type: "open" as const,
    organizationId: "org",
    sessionId: "session",
    agentId: "agent",
    folder: "main" as const,
    epoch: 0,
    prefix: "",
    mcpServers: [],
  };
  expect(commandSchema.parse(open)).toEqual(open);
  expect(() => commandSchema.parse({ ...open, fresh: true, nativeSessionId: "old" })).toThrow();
  expect(() => commandSchema.parse({ ...open, fresh: true, requireResume: true })).toThrow();
  const { epoch: _epoch, ...withoutEpoch } = open;
  expect(() => commandSchema.parse(withoutEpoch)).toThrow();
  expect(() => commandSchema.parse({ ...open, cwd: "C:/other" })).toThrow();
  expect(() => commandSchema.parse({ ...open, folder: { keeper: false } })).toThrow();
  expect(() =>
    commandSchema.parse({
      ...open,
      mcpServers: [
        {
          id: "tools",
          name: "Tools",
          transport: "stdio",
          command: "tool",
          environment: { API_KEY: "value" },
        },
      ],
    }),
  ).toThrow();
  expect(() =>
    commandSchema.parse({ type: "configure", organizationId: "org", agents: [] }),
  ).toThrow();
  expect(() =>
    commandSchema.parse({
      type: "steer",
      organizationId: "org",
      sessionId: "session",
      turnId: crypto.randomUUID(),
      inputId: "item",
      text: "x".repeat(1_000_001),
    }),
  ).toThrow();
});
