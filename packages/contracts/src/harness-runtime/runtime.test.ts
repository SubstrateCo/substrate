import { commandSchema } from "./runtime.ts";
import { expect, test } from "bun:test";

test("history replay requires a native session and cannot replace it with a fresh session", () => {
  const replay = {
    type: "open",
    organizationId: "org",
    sessionId: "session",
    agentId: "agent",
    folder: "main",
    epoch: 0,
    prefix: "",
    mcpServers: [],
    replayFrom: "start",
  };
  expect(commandSchema.safeParse(replay).success).toBe(false);
  expect(commandSchema.safeParse({ ...replay, nativeSessionId: "native-session" }).success).toBe(
    true,
  );
  expect(
    commandSchema.safeParse({ ...replay, nativeSessionId: "native-session", fresh: true }).success,
  ).toBe(false);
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
  expect(commandSchema.safeParse(open).success).toBe(true);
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
