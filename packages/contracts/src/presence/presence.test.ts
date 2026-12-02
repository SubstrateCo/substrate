import { presenceClientMessage, presenceEvent, updatePresencePreferences } from "./index";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";

test("presence wire rejects excess watches, identity spoofing, timestamps and unknown states", () => {
  expect(
    presenceClientMessage.safeParse({
      type: "presence.watch",
      actorIds: Array.from({ length: 101 }, () => id),
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "active",
      actorId: id,
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "active",
      userId: "victim",
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "away",
      timestamp: 123,
    }).success,
  ).toBe(false);
  expect(
    presenceEvent.safeParse({
      version: 1,
      type: "presence",
      organizationId: "org",
      entries: [[id, "unknown"]],
    }).success,
  ).toBe(false);
  expect(
    presenceEvent.parse({
      version: 1,
      type: "presence",
      organizationId: "org",
      entries: [[id, "away"]],
    }).entries,
  ).toEqual([[id, "away"]]);
});

test("presence preference PATCH is partial and validates duration, mode and privacy flags", () => {
  expect(updatePresencePreferences.parse({ organizationId: "org", partnerSharing: false })).toEqual(
    { organizationId: "org", partnerSharing: false },
  );
  for (const input of [
    { expiresAt: "tomorrow" },
    { mode: "active" },
    { sharing: "true" },
    { userId: "victim" },
  ])
    expect(updatePresencePreferences.safeParse(input).success).toBe(false);
});
