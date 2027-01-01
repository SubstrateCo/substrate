import type { HostItem, HostTurn } from "@substrate/contracts/agent-work/control";

import { automationMetrics } from "./automation-metrics";
import { expect, test } from "bun:test";

const now = Date.parse("2026-12-30T12:00:00Z");

function turn(...refs: HostItem["sourceRef"][]): HostTurn {
  return {
    turn: {
      id: "turn",
      userAgentId: "agent",
      sessionId: "session",
      folderKey: "main:agent",
      kind: "unattended",
      status: "assigned",
      attempt: 1,
      generation: 1,
      handoff: false,
      interruption: null,
      recoveries: 0,
      autoContinue: true,
      resumesTurnId: null,
      leaseExpiresAt: null,
      createdAt: new Date(now).toISOString(),
      startedAt: null,
    },
    session: {
      id: "session",
      userAgentId: "agent",
      key: "routine:agent",
      kind: "routine",
      status: "working",
      origin: null,
      destination: null,
      resetGeneration: 0,
      resetReason: null,
    },
    items: refs.map((sourceRef, index) => ({
      id: String(index),
      sessionId: "session",
      source: sourceRef.source,
      sourceRef,
      body: null,
      lane: "background",
      status: "pending",
      steered: false,
      request: null,
      createdAt: new Date(now).toISOString(),
    })),
  };
}

test("counts routine inputs using scheduled time, including the 15-minute boundary", () => {
  const routine = (scheduledAt: string): HostItem["sourceRef"] => ({
    source: "routine",
    routineId: "routine",
    revision: 1,
    scheduledAt,
  });
  expect(
    automationMetrics(
      turn(
        routine("2026-12-30T11:45:00Z"),
        routine("2026-12-30T11:45:00.001Z"),
        routine("2026-12-30T11:00:00Z"),
        routine("invalid"),
        routine("2026-12-30T12:01:00Z"),
        { source: "recovery", turnId: "old-turn" },
      ),
      now,
    ),
  ).toEqual({
    routineInputs: 5,
    overdueRoutineInputs: 2,
    subscriptionInputs: 0,
    subscriptionEvents: 0,
    batchedSubscriptionInputs: 0,
  });
});

test("counts distinct listed references per type and input, plus overflow", () => {
  const subscription = (
    activityIds: string[],
    messageIds: string[],
    more: number,
  ): HostItem["sourceRef"] => ({
    source: "subscription_event",
    subscriptionId: "subscription",
    activityIds,
    messageIds,
    more,
  });
  expect(
    automationMetrics(
      turn(
        subscription(["same", "same"], ["same", "message", "message"], 2),
        subscription([], ["message"], 0),
        subscription([], [], 0),
        { source: "subscription_review", reason: "weekly", period: "2026-W53" },
      ),
      now,
    ),
  ).toEqual({
    routineInputs: 0,
    overdueRoutineInputs: 0,
    subscriptionInputs: 3,
    subscriptionEvents: 6,
    batchedSubscriptionInputs: 1,
  });
});
