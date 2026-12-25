import {
  presenceActivityInput,
  presenceWatchInput,
  realtimeConnectInput,
  realtimeEvent,
  realtimeKeys,
  viewingInput,
} from "./index";
import { expect, test } from "bun:test";

test("ready keeps its replay, and a ready from a server without replay still parses", () => {
  const change = {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain: "tasks",
    projectId: "project",
    ageMs: 120,
  } as const;
  const replay = { coveredMs: 10_000, changes: [change] };
  expect(realtimeEvent.parse({ version: 1, type: "ready", replay })).toEqual({
    version: 1,
    type: "ready",
    replay,
  });
  expect(realtimeEvent.parse({ version: 1, type: "ready" })).toEqual({ version: 1, type: "ready" });
});

test("audience keys preserve workspace-specific actor identity", () => {
  expect(realtimeKeys.actor("workspace-a", "actor")).not.toEqual(
    realtimeKeys.actor("workspace-b", "actor"),
  );
});

test("realtime IPC inputs are strict at definition time", () => {
  expect(realtimeConnectInput.safeParse({ organizationId: null, extra: true }).success).toBe(false);
  expect(presenceActivityInput.safeParse({ activity: "active", extra: true }).success).toBe(false);
  expect(presenceWatchInput.safeParse({ actorIds: [], extra: true }).success).toBe(false);
  expect(viewingInput.safeParse({ views: [], extra: true }).success).toBe(false);
});
