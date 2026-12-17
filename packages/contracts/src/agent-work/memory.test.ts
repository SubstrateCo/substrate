import { hostSubmitReflectInput } from "./control/input.ts";
import { hostItem } from "./control/items.ts";
import {
  MemoryCapacityError,
  memoryCapacityDetails,
  memoryScopeKey,
  memoryScopeSchema,
} from "./memory.ts";
import { folderKeys, sessionKeys } from "./sessions/wakes.ts";
import { wakeDedupeKeys } from "./sessions/wakes.ts";
import { triggerRegistry } from "./triggers/registry.ts";
import { expect, test } from "bun:test";

test("memory scope keys keep record kinds distinct and reject an unscoped record", () => {
  const id = crypto.randomUUID();
  expect([
    memoryScopeKey({ kind: "profile" }),
    memoryScopeKey({ kind: "notes" }),
    memoryScopeKey({ kind: "subscription", id }),
    memoryScopeKey({ kind: "routine", id }),
  ]).toEqual(["profile", "notes", `subscription:${id}`, `routine:${id}`]);
  expect(memoryScopeSchema.safeParse({ kind: "subscription" }).success).toBe(false);
  expect(memoryScopeSchema.safeParse({ kind: "profile", id }).success).toBe(false);
});

test("capacity notices distinguish the exact jobs that need space without exposing raw keys in labels", () => {
  const routine = crypto.randomUUID();
  const subscription = crypto.randomUUID();
  const error = new MemoryCapacityError([
    { key: `routine:${routine}`, amount: 12 },
    { key: `subscription:${subscription}`, amount: 1 },
    { key: "notes", amount: 2 },
  ]);
  const { message, scopes } = memoryCapacityDetails(error.message);
  expect(message).toContain(`12 more routine characters (${routine.slice(0, 8)})`);
  expect(message).toContain(`1 more subscription character (${subscription.slice(0, 8)})`);
  expect(message).toContain("2 more note slots");
  expect(scopes).toEqual([
    { kind: "routine", id: routine },
    { kind: "subscription", id: subscription },
  ]);
  expect(memoryCapacityDetails("[routine:invalid]").scopes).toEqual([]);
});

test("reflection uses a separate folder and a host-only non-steerable background trigger", () => {
  const id = crypto.randomUUID();
  expect(sessionKeys.memory(id)).toBe(`memory:${id}`);
  expect(folderKeys.memory(id)).not.toBe(folderKeys.main(id));
  expect(wakeDedupeKeys.reflect("42")).toBe("reflect:42");
  expect(triggerRegistry.reflect).toEqual({
    origin: "host",
    principal: "system",
    lane: "background",
    turnMode: "unattended",
    steerable: false,
    canStartTurn: true,
    recheck: "none",
    envelope: "system",
  });
  const input = { organizationId: "org", installationId: id, userAgentId: id, through: "42" };
  expect(hostSubmitReflectInput.parse(input)).toEqual(input);
  expect(hostItem.shape.sourceRef.parse({ source: "reflect", through: "42" })).toEqual({
    source: "reflect",
    through: "42",
  });
});
