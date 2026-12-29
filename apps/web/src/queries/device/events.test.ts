import type { DeviceEvent } from "@substrate/contracts/device-api";

import type { QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createDeviceEventBatcher, matchesDeviceEventQuery } from "./events";
import { platformOrigin } from "@/api/device/runtime";
import { deviceA, deviceB } from "@/api/device/test-support";
import { expect, test } from "bun:test";

const scope = { platformOrigin: platformOrigin(), userId: "user", deviceId: deviceA };

test("granular agent-work hints refresh the recorded turn and agent without touching harnesses or other devices", () => {
  const event: DeviceEvent = {
    version: 1,
    id: "work",
    organizationId: "org",
    type: "agent-work",
    agentId: "agent",
    turnId: "turn",
  };
  for (const key of [
    queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA),
    queryKeys.agentWorkTurnRuns("user", "org", "turn", deviceA),
    queryKeys.agentWorkHomed("user", "org", deviceA),
    queryKeys.agentWorkMemory("user", "org", "agent", deviceA),
    queryKeys.agentWorkUsage("user", "org", 7, deviceA),
  ])
    expect(matchesDeviceEventQuery(key, scope, event)).toBe(true);
  for (const key of [
    queryKeys.agentWorkTurnEvents("user", "org", "other", deviceA),
    queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceB),
    queryKeys.agentWorkMemory("user", "org", "other", deviceA),
    queryKeys.harnessStatus("user", "org", deviceA),
    queryKeys.mcpConnections("user", "org", deviceA),
  ])
    expect(matchesDeviceEventQuery(key, scope, event)).toBe(false);
});

test("unscoped work hints and memory-only hints preserve their intended invalidation boundaries", () => {
  const event: DeviceEvent = { version: 1, id: "work", organizationId: "org", type: "agent-work" };
  expect(
    matchesDeviceEventQuery(
      queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA),
      scope,
      event,
    ),
  ).toBe(true);
  expect(
    matchesDeviceEventQuery(
      queryKeys.agentWorkTurnRuns("user", "org", "turn", deviceA),
      scope,
      event,
    ),
  ).toBe(true);
  expect(
    matchesDeviceEventQuery(queryKeys.agentWorkMemory("user", "org", "agent", deviceA), scope, {
      ...event,
      kind: "memory",
      agentId: "agent",
    }),
  ).toBe(true);
  expect(
    matchesDeviceEventQuery(queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA), scope, {
      ...event,
      kind: "memory",
      agentId: "agent",
    }),
  ).toBe(false);
});
test("harness SSE preserves auth model invalidation and readiness while isolating other devices and workspaces", () => {
  const event: DeviceEvent = {
    version: 1,
    id: "auth-change",
    organizationId: "org",
    type: "harness",
    harness: "codex",
  };
  for (const agentId of [undefined, "agent"])
    expect(
      matchesDeviceEventQuery(
        queryKeys.harnessModels("user", "org", "codex", agentId, deviceA),
        scope,
        event,
      ),
    ).toBe(true);
  expect(
    matchesDeviceEventQuery(queryKeys.harnessStatus("user", "org", deviceA), scope, event),
  ).toBe(true);
  for (const key of [
    queryKeys.harnessModels("user", "org", "claude", undefined, deviceA),
    queryKeys.harnessModels("user", "org", "codex", undefined, deviceB),
    queryKeys.harnessStatus("user", "other-org", deviceA),
  ])
    expect(matchesDeviceEventQuery(key, scope, event)).toBe(false);
});
function transcript(id = "event"): DeviceEvent {
  return {
    version: 1,
    id,
    organizationId: "org",
    type: "transcript",
    agentId: "agent",
    turnId: "turn",
    entry: {
      turnId: "turn",
      seq: 1,
      attempt: 1,
      itemId: null,
      createdAt: new Date().toISOString(),
      kind: "text",
      data: { text: "Hello" },
    },
  };
}

test("streaming transcript text refreshes only that turn, preserving harness, memory, and usage budgets", () => {
  const event = transcript();
  expect(
    matchesDeviceEventQuery(
      queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA, "agent"),
      scope,
      event,
    ),
  ).toBe(true);
  const untouched = [
    queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceB, "agent"),
    queryKeys.agentWorkTurnEvents("user", "other-org", "turn", deviceA, "agent"),
    queryKeys.agentWorkTurnEvents("another-user", "org", "turn", deviceA, "agent"),
    queryKeys.agentWorkTurnRuns("user", "org", "turn", deviceA),
    queryKeys.harnessStatus("user", "org", deviceA),
    queryKeys.harnessModels("user", "org", "codex", "agent", deviceA),
    queryKeys.agentWorkMemory("user", "org", "agent", deviceA),
    queryKeys.agentWorkUsage("user", "org", 7, deviceA),
  ];
  for (const key of untouched) expect(matchesDeviceEventQuery(key, scope, event)).toBe(false);
});

test("SSE burst budget: 100 transcript hints and a memory hint produce one union invalidation and retain the final target", () => {
  const invalidated: Array<(key: QueryKey) => boolean> = [];
  const batcher = createDeviceEventBatcher(scope, (matches) => invalidated.push(matches));
  for (let index = 0; index < 100; index++) batcher.receive(transcript(String(index)));
  batcher.receive({
    version: 1,
    id: "memory",
    type: "memory",
    organizationId: "org",
    agentId: "agent",
  });
  expect(invalidated).toHaveLength(0);
  batcher.flush();
  expect(invalidated).toHaveLength(1);
  expect(invalidated[0]!(queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceA))).toBe(true);
  expect(invalidated[0]!(queryKeys.agentWorkMemory("user", "org", "agent", deviceA))).toBe(true);
  expect(invalidated[0]!(queryKeys.agentWorkTurnEvents("user", "org", "turn", deviceB))).toBe(
    false,
  );
  batcher.dispose();
});

test("run hints for simultaneous turns of one agent retain both run-list targets", () => {
  const invalidated: Array<(key: QueryKey) => boolean> = [];
  const batcher = createDeviceEventBatcher(scope, (matches) => invalidated.push(matches));
  for (const turnId of ["first", "second"])
    batcher.receive({
      version: 1,
      id: turnId,
      organizationId: "org",
      type: "run",
      agentId: "agent",
      run: {
        turnId,
        attempt: 1,
        sessionId: "session",
        userAgentId: "agent",
        epoch: 1,
        eventCount: 0,
        createdAt: new Date().toISOString(),
      },
    });
  batcher.flush();
  expect(invalidated).toHaveLength(1);
  for (const turnId of ["first", "second"])
    expect(invalidated[0]!(queryKeys.agentWorkTurnRuns("user", "org", turnId, deviceA))).toBe(true);
  expect(invalidated[0]!(queryKeys.agentWorkHomed("user", "org", deviceA))).toBe(true);
  batcher.dispose();
});
