import type { WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";

import { recordTrialTool, type TrialToolTrace } from "./trial-tools.ts";
import { expect, test } from "bun:test";

function trace(id: string, attempt = 1): TrialToolTrace {
  return {
    invocationIndex: 0,
    record: {
      turnId: id,
      attempt,
      sessionId: `${id}-session`,
      calls: [],
      envelope: "",
      text: "",
      status: "completed",
      ms: 0,
      nativeItems: [],
      nativeFailed: [],
      permissionPrompts: [],
    },
  };
}

const request = (turnId: string, attempt = 1) => ({
  tool: "search",
  input: { query: turnId },
  turn: { turnId, attempt },
});
const success: WorkspaceApiResult = { success: true, data: {} };

test("collaboration tool evidence stays with its session when calls finish in reverse order", async () => {
  const first = trace("follower");
  const second = trace("interactive");
  second.invocationIndex = 1;
  const traces = new Map([
    ["follower", first],
    ["interactive", second],
  ]);
  const pending = Promise.withResolvers<WorkspaceApiResult>();
  const errors: unknown[] = [];
  const earlier = recordTrialTool(
    traces,
    request("follower"),
    () => pending.promise,
    (error) => errors.push(error),
  );
  await recordTrialTool(
    traces,
    request("interactive"),
    async () => success,
    (error) => errors.push(error),
  );
  pending.resolve(success);
  await earlier;
  expect(
    first.record.calls.map((call) => [
      call.turnId,
      call.sessionId,
      call.invocationIndex,
      call.input.query,
    ]),
  ).toEqual([["follower", "follower-session", 0, "follower"]]);
  expect(
    second.record.calls.map((call) => [
      call.turnId,
      call.sessionId,
      call.invocationIndex,
      call.input.query,
    ]),
  ).toEqual([["interactive", "interactive-session", 1, "interactive"]]);
  expect(errors).toEqual([]);
});

test("collaboration late tool results cannot steer a replacement attempt or pollute its calls", async () => {
  const old = trace("work");
  let oldSteered = false;
  old.afterCall = async () => {
    oldSteered = true;
  };
  const traces = new Map([["work", old]]);
  const pending = Promise.withResolvers<WorkspaceApiResult>();
  const earlier = recordTrialTool(
    traces,
    request("work"),
    () => pending.promise,
    () => {},
  );
  const replacement = trace("work", 2);
  traces.set("work", replacement);
  pending.resolve(success);
  await earlier;
  expect(old.record.calls).toHaveLength(1);
  expect(replacement.record.calls).toEqual([]);
  expect(oldSteered).toBe(false);
  let ran = false;
  const rejected = await recordTrialTool(
    traces,
    request("work"),
    async () => {
      ran = true;
      return success;
    },
    () => {},
  ).catch((error) => error);
  expect(rejected).toBeInstanceOf(Error);
  expect(rejected instanceof Error ? rejected.message : "").toContain("No live trace for attempt");
  expect(ran).toBe(false);
});
