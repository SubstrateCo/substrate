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

test("fresh sessions reject resume options", () => {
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
  expect(commandSchema.safeParse({ ...open, fresh: true }).success).toBe(true);
  expect(() => commandSchema.parse({ ...open, fresh: true, nativeSessionId: "old" })).toThrow();
  expect(() => commandSchema.parse({ ...open, fresh: true, requireResume: true })).toThrow();
});
