import type { HostTurn } from "@substrate/contracts/agent-work/control";

import { claimAfterHandoffs, type PendingHandoff } from "./handoffs.ts";
import type { RunRecord } from "./runner.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

function hostTurn(sessionId: string, handoff: boolean): HostTurn {
  // SAFETY: the scheduling helper reads only these host-turn fields.
  return { session: { id: sessionId }, turn: { handoff } } as HostTurn;
}

function completed(): RunRecord["turns"][number] {
  return {
    envelope: "",
    status: "completed",
    ms: 0,
    calls: [],
    nativeItems: [],
    nativeFailed: [],
    permissionPrompts: [],
    text: "",
  };
}

test("eval handoff: records the marker separately before its same-session demand", async () => {
  const pending = new Map<string, PendingHandoff>([["dm", { step: "restart", stepIndex: 1 }]]);
  const record: Pick<RunRecord, "turns"> = { turns: [] };
  const demand = hostTurn("dm", false);
  const other = hostTurn("thread", false);
  const queued = [other, demand];
  let epoch = 0;
  const executed: string[] = [];
  const result = await claimAfterHandoffs(
    hostTurn("dm", true),
    pending,
    record,
    async () => {
      executed.push("handoff");
      epoch++;
      return completed();
    },
    async (sessionId) => {
      expect(epoch).toBe(1);
      const index = queued.findIndex((turn) => turn.session.id === sessionId);
      return queued.splice(index, 1)[0] ?? null;
    },
  );
  expect(result).toBe(demand);
  expect(queued).toEqual([other]);
  expect(executed).toEqual(["handoff"]);
  expect(record.turns.map(({ step, stepIndex }) => ({ step, stepIndex }))).toEqual([
    { step: "restart", stepIndex: 1 },
  ]);
});

test("eval handoff: unrelated work leaves the marker pending", async () => {
  const pending = new Map<string, PendingHandoff>([["dm", { step: "handoff", stepIndex: 1 }]]);
  const record: Pick<RunRecord, "turns"> = { turns: [] };
  const unrelated = hostTurn("thread", false);
  let executions = 0;
  let claims = 0;
  const result = await claimAfterHandoffs(
    unrelated,
    pending,
    record,
    async () => {
      executions++;
      return completed();
    },
    async () => {
      claims++;
      return null;
    },
  );
  expect(result).toBe(unrelated);
  expect(executions).toBe(0);
  expect(claims).toBe(0);
  expect(record.turns).toEqual([]);
  expect(pending.get("dm")).toEqual({ step: "handoff", stepIndex: 1 });
});

test("eval handoff: a failed marker retains evidence and does not claim its demand", async () => {
  const pending = new Map<string, PendingHandoff>([["dm", { step: "handoff", stepIndex: 1 }]]);
  const record: Pick<RunRecord, "turns"> = { turns: [] };
  let claims = 0;
  await rejects(
    claimAfterHandoffs(
      hostTurn("dm", true),
      pending,
      record,
      async () => ({ ...completed(), status: "failed", error: "Handoff failed" }),
      async () => {
        claims++;
        return hostTurn("dm", false);
      },
    ),
    /Handoff failed/,
  );
  expect(claims).toBe(0);
  expect(record.turns).toMatchObject([
    { step: "handoff", stepIndex: 1, status: "failed", error: "Handoff failed" },
  ]);
});
