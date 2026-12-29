import { dispatchAgentWork } from "./agent-work-bridge.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("the bridge rejects unknown methods and malformed IDs before the runtime sees them", async () => {
  const calls: { method: string; args: unknown[] }[] = [];
  const unexpected =
    (method: string) =>
    (...args: unknown[]) => {
      calls.push({ method, args });
      throw new Error("Unexpected runtime call.");
    };
  const runtime: Parameters<typeof dispatchAgentWork>[0] = {
    turnRuns: async (turnId) => {
      calls.push({ method: "turnRuns", args: [turnId] });
      return [];
    },
    turnEvents: unexpected("turnEvents"),
    homedAgents: unexpected("homedAgents"),
    memoryList: unexpected("memoryList"),
    memoryUpdate: unexpected("memoryUpdate"),
    memoryRemove: unexpected("memoryRemove"),
    usage: unexpected("usage"),
  };
  await rejects(dispatchAgentWork(runtime, "stop", crypto.randomUUID()), Error);
  await rejects(dispatchAgentWork(runtime, "turnRuns", "../../etc"), Error);
  await rejects(dispatchAgentWork(runtime, "memory.list", "../../etc"), Error);
  await rejects(dispatchAgentWork(runtime, "memory.update", [crypto.randomUUID(), ""]), Error);
  await rejects(dispatchAgentWork(runtime, "usage", { organizationId: "", days: 7 }), Error);
  await rejects(dispatchAgentWork(runtime, "usage", { organizationId: "org-1", days: 2 }), Error);
  await rejects(dispatchAgentWork(runtime, "usage", { organizationId: "org-1", days: "7" }), Error);
  expect(calls).toEqual([]);
  const id = crypto.randomUUID();
  await dispatchAgentWork(runtime, "turnRuns", id);
  expect(calls).toEqual([{ method: "turnRuns", args: [id] }]);
});

test("usage passes the validated organization and range through the bridge", async () => {
  const calls: unknown[] = [];
  const unexpected = () => {
    throw new Error("Unexpected runtime call.");
  };
  const report = { buckets: [123], rows: [] };
  const runtime: Parameters<typeof dispatchAgentWork>[0] = {
    turnRuns: unexpected,
    turnEvents: unexpected,
    homedAgents: unexpected,
    memoryList: unexpected,
    memoryUpdate: unexpected,
    memoryRemove: unexpected,
    usage: async (input) => {
      calls.push(input);
      return report;
    },
  };
  expect(await dispatchAgentWork(runtime, "usage", { organizationId: "org-1", days: 30 })).toEqual(
    report,
  );
  expect(calls).toEqual([{ organizationId: "org-1", days: 30 }]);
});
